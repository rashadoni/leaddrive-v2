/**
 * The contract of a purchase (docs/module-plans/procurement-merge.md, stage 8). Whoever won a tender or an auction gets a contract by
 * itself, an order by a press; «Müqavilələr» makes it (lib/clm/contract-requests.ts). Here is only what was agreed.
 */
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { askForContract, contractStandings, takeBackContracts, type ContractAsk, type ContractStanding } from "@/lib/clm/contract-requests"
import { auctionNumber } from "@/lib/procurement/auction/rules"
import type { Offer } from "@/lib/procurement/inquiry/rules"
import { procurementNumber } from "@/lib/procurement/numbering"
import { tenderNumber, type TenderLot } from "@/lib/procurement/tender/rules"
import { organizationLocale } from "@/lib/ticketing/customer-locale"

/** The one door from purchasing into «Müqavilələr»: a tender, an auction and an order come through this file. */
export { contractStandings, takeBackContracts, type ContractStanding }

interface Goods { name: string; unit: string | null; quantity: number; unitPrice: number }
const round = (value: number) => Math.round(value * 100) / 100
/** A supply agreement is for a year until somebody changes it, as the ready-made template offers. */
const MONTHS = 12
/** When it is paid is a term of the text; the annex says what the whole sum is paid after. */
const AFTER: Record<"az" | "ru" | "en", { goods: string; terms: string }> = {
  az: { goods: "mallar qəbul edildikdən sonra", terms: "Təchizatçının təklifindəki şərt" }, ru: { goods: "после приёмки товаров", terms: "Условие из предложения поставщика" }, en: { goods: "after the goods are accepted", terms: "The term from the supplier's offer" },
}
function draftOf(goods: readonly Goods[], terms: string | null, lang: "az" | "ru" | "en"): ContractAsk["draft"] {
  // A supplier names a price with every tax inside: the contract does not take a tax out of it.
  return {
    starter: "supply", months: MONTHS, lang, notes: terms ? `${AFTER[lang].terms}: ${terms}` : null,
    typed: { we_supply: false, goods_kind: goods.map((one) => one.name).join(", ").slice(0, 1000) },
    parts: { vatRate: 0, oneTime: { lines: goods.map((one) => ({ ...one, name: one.name.slice(0, 500) })), discountPct: 0, stages: [{ percent: 100, trigger: "event", eventText: AFTER.az.goods }] }, monthly: { lines: [], discountPct: 0, billingDay: 1, paymentDays: 10 } },
  }
}
const sumOf = (goods: readonly Goods[]) => round(goods.reduce((all, one) => all + round(one.quantity * one.unitPrice), 0))
const langOfCompany = async (orgId: string) => organizationLocale((await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }))?.settings)

export const tenderKey = (tenderId: string, supplierId: string) => `tender:${tenderId}:${supplierId}`
/** One contract per winner, whatever number of lots it won: only the lines of those lots. After the pause, never before. */
export async function askForTenderContracts(orgId: string, tenderId: string, now: Date): Promise<number> {
  const tender = await prisma.procurementTender.findFirst({ where: { id: tenderId, organizationId: orgId, stage: { in: ["decided", "done"] }, pauseUntil: { lte: now } } })
  if (!tender) return 0
  const [awards, bids, items, lang] = await Promise.all([
    prisma.procurementTenderAward.findMany({ where: { tenderId, organizationId: orgId, bidId: { not: null } } }) as Promise<{ lotId: string; bidId: string }[]>,
    prisma.procurementTenderBid.findMany({ where: { tenderId, organizationId: orgId } }) as Promise<{ id: string; inviteId: string; offer: unknown }[]>,
    prisma.purchaseRequestItem.findMany({ where: { requestId: tender.requestId, organizationId: orgId }, select: { id: true, name: true, unit: true, quantity: true } }) as Promise<{ id: string; name: string; unit: string | null; quantity: unknown }[]>, langOfCompany(orgId),
  ])
  const invites: { id: string; supplierId: string }[] = await prisma.supplierInquiryInvite.findMany({ where: { organizationId: orgId, inquiryId: tender.inquiryId }, select: { id: true, supplierId: true } })
  let asked = 0
  for (const bid of bids) {
    const own = awards.filter((award) => award.bidId === bid.id)
    if (!own.length) continue
    const offer = bid.offer as Offer, supplierId = invites.find((one) => one.id === bid.inviteId)!.supplierId, lots = tender.lots as unknown as TenderLot[]
    const goods = own.flatMap((award) => lots.find((lot) => lot.id === award.lotId)!.itemIds).map((itemId): Goods => { const item = items.find((one) => one.id === itemId)!; return { name: item.name, unit: item.unit, quantity: Number(item.quantity), unitPrice: offer.items.find((line) => line.requestItemId === itemId)!.unitPrice } })
    if (await askForContract(orgId, { source: "tender", sourceId: tenderId, sourceKey: tenderKey(tenderId, supplierId), sourceNumber: tenderNumber(tender.seq), side: "buy", title: tender.title, companyId: supplierId, amount: sumOf(goods), currency: offer.currency, draft: draftOf(goods, offer.terms, lang), requestedById: tender.decidedById })) asked += 1
  }
  return asked
}

async function askForOrder(orgId: string, orderId: string, as: Pick<ContractAsk, "source" | "sourceId" | "sourceKey" | "sourceNumber" | "requestedById"> & { title: string | null }) {
  const order = await prisma.purchaseOrder.findFirst({ where: { id: orderId, organizationId: orgId }, include: { items: { orderBy: { sortOrder: "asc" } }, quote: { select: { terms: true } } } })
  if (!order) return null
  const goods = (order.items as { name: string; unit: string | null; quantity: unknown; unitPrice: unknown }[]).map((one): Goods => ({ name: one.name, unit: one.unit, quantity: Number(one.quantity), unitPrice: Number(one.unitPrice) }))
  return askForContract(orgId, { ...as, title: as.title ?? goods.map((one) => one.name).join(", ").slice(0, 200), side: "buy", companyId: order.supplierId, amount: sumOf(goods), currency: order.currency, draft: draftOf(goods, order.quote?.terms ?? null, await langOfCompany(orgId)) })
}
export async function askForAuctionContract(orgId: string, auctionId: string) {
  const auction = await prisma.procurementAuction.findFirst({ where: { id: auctionId, organizationId: orgId, status: "decided" } })
  return auction?.orderId ? askForOrder(orgId, auction.orderId, { source: "auction", sourceId: auctionId, sourceKey: `auction:${auctionId}`, sourceNumber: auctionNumber(auction.seq), requestedById: auction.closedById, title: auction.title }) : null
}

/** Which contract an order stands on: its tender's or auction's when it came from one. */
export async function contractKeyOfOrder(orgId: string, order: { id: string; supplierId: string }): Promise<string> {
  const award = await prisma.procurementTenderAward.findFirst({ where: { organizationId: orgId, orderId: order.id }, select: { tenderId: true } })
  if (award) return tenderKey(award.tenderId, order.supplierId)
  const auction = await prisma.procurementAuction.findFirst({ where: { organizationId: orgId, orderId: order.id }, select: { id: true } })
  return auction ? `auction:${auction.id}` : `order:${order.id}`
}
/** «Müqavilə hazırla» on an order. */
export async function askForOrderContract(orgId: string, userId: string, orderId: string) {
  const order = await prisma.purchaseOrder.findFirst({ where: { id: orderId, organizationId: orgId }, select: { id: true, seq: true, supplierId: true } })
  if (!order) return null
  const key = await contractKeyOfOrder(orgId, order)
  if (key.startsWith("tender:")) { await askForTenderContracts(orgId, key.split(":")[1], new Date()); return (await contractStandings(orgId, [key])).get(key) ?? null }
  if (key.startsWith("auction:")) await askForAuctionContract(orgId, key.split(":")[1])
  else await askForOrder(orgId, orderId, { source: "order", sourceId: orderId, sourceKey: key, sourceNumber: procurementNumber("order", order.seq), requestedById: userId, title: null })
  return (await contractStandings(orgId, [key])).get(key) ?? null
}
export const contractOfOrder = async (orgId: string, order: { id: string; supplierId: string }): Promise<ContractStanding | null> => { const key = await contractKeyOfOrder(orgId, order); return (await contractStandings(orgId, [key])).get(key) ?? null }

/** On the tick, under its bypass: a decision whose pause has just ended asks for its contracts. Asked once — the request is the mark. */
export async function askForDecidedTenders(now: Date): Promise<void> {
  const over: { id: string; organizationId: string }[] = await prisma.procurementTender.findMany({ where: { stage: { in: ["decided", "done"] }, pauseUntil: { lte: now, gt: new Date(now.getTime() - 3 * 86_400_000) } }, take: 100, orderBy: { pauseUntil: "desc" }, select: { id: true, organizationId: true } })
  if (!over.length) return
  const asked = new Set(((await prisma.contractRequest.findMany({ where: { source: "tender", sourceId: { in: over.map((one) => one.id) } }, select: { sourceId: true } })) as { sourceId: string }[]).map((one) => one.sourceId))
  for (const one of over.filter((tender) => !asked.has(tender.id))) {
    try { await runWithTenant(one.organizationId, () => askForTenderContracts(one.organizationId, one.id, now)) } catch (error) { console.error("[procurement] contracts of a tender not asked", error instanceof Error ? error.name : typeof error) }
  }
}
