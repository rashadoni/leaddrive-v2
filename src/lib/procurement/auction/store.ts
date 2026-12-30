/**
 * A reverse auction — the company's side. The invitations and the supplier's link are those of an asking of prices; the end of the
 * auction is the `dueAt` of that asking, and every bid meets it under the lock of its row.
 */
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { sendEmail } from "@/lib/email"
import { formatDate } from "@/lib/format-date"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { buyerOf } from "@/lib/procurement/company"
import { askForAuctionContract, contractStandings } from "@/lib/procurement/contracts"
import { insertOrder } from "@/lib/procurement/create-order"
import { inquiryLang } from "@/lib/procurement/inquiry/rules"
import { InquiryRefusal, askSuppliers, linkOf, type AskedSupplier } from "@/lib/procurement/inquiry/store"
import { procurementNumber } from "@/lib/procurement/numbering"
import { supplierBlocks } from "@/lib/procurement/supplier-card/block"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { auctionLetter, type AuctionLetterKind } from "./letter"
import { MAX_LENGTH_MINUTES, auctionNumber, auctionStage, standings, type AuctionCard, type AuctionRow, type Bid, type BidItem } from "./rules"
import { saleOfRequest } from "./running"

type Tx = Prisma.TransactionClient
type Auction = Prisma.ProcurementAuctionGetPayload<object>
type Invite = Prisma.SupplierInquiryInviteGetPayload<object>
type BidRow = Prisma.ProcurementAuctionBidGetPayload<object>
export const bidOf = (row: BidRow): Bid => ({ inviteId: row.inviteId, total: Number(row.total), at: row.createdAt.toISOString() })
export const bidsOf = async (db: Tx | typeof prisma, auction: Pick<Auction, "id" | "organizationId">): Promise<BidRow[]> => db.procurementAuctionBid.findMany({ where: { organizationId: auction.organizationId, auctionId: auction.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })

export interface NewAuction { requestId: string; title: string; suppliers: AskedSupplier[]; startAt: Date | null; minutes: number; stepPct: number; message?: string | null; lang?: unknown }
export async function createAuction(orgId: string, userId: string, input: NewAuction, now = new Date()): Promise<{ id: string; invited: number; emailed: number }> {
  if (input.suppliers.length < 2) throw new InquiryRefusal("TWO_SUPPLIERS", 400)
  const startAt = input.startAt ?? now
  if (startAt.getTime() < now.getTime() - 60_000) throw new InquiryRefusal("START_PASSED", 400)
  if (startAt.getTime() > now.getTime() + 60 * 86_400_000) throw new InquiryRefusal("DUE_FAR", 400)
  if (input.minutes < 10 || input.minutes > MAX_LENGTH_MINUTES) throw new InquiryRefusal("INVALID", 400)
  if (!(await prisma.purchaseRequestItem.count({ where: { organizationId: orgId, requestId: input.requestId } }))) throw new InquiryRefusal("NOT_FOUND", 404)
  const currency = await resolveOrgDefaultCurrency(orgId), dueAt = new Date(startAt.getTime() + input.minutes * 60_000)
  let id = ""
  const made = await askSuppliers({ orgId, userId, requestId: input.requestId, suppliers: input.suppliers, message: input.message, lang: input.lang, now, own: { kind: "auction", dueAt, make: async (tx, inquiryId) => {
    const other = await saleOfRequest(tx, orgId, input.requestId, now)
    if (other) throw new InquiryRefusal(other, 409)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`procurement-auction:${orgId}`})::bigint)`
    const seq = ((await tx.procurementAuction.aggregate({ where: { organizationId: orgId }, _max: { seq: true } }))._max.seq ?? 0) + 1
    id = (await tx.procurementAuction.create({ data: { organizationId: orgId, inquiryId, requestId: input.requestId, seq, title: input.title.trim(), currency, startAt, stepPct: new Prisma.Decimal(input.stepPct), createdById: userId, createdAt: now }, select: { id: true } })).id
  } } })
  return { id, invited: made.invited, emailed: made.emailed }
}

/** «30 dekabr, 15:00» by the company's clock. */
export const hourText = (moment: Date, lang: string, zone: string) => formatDate(moment, lang, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: zone })
/** The letter to one supplier; `false` — no address or the mailer refused. */
export async function writeAboutAuction(auction: Auction, invite: Invite, kind: AuctionLetterKind, more: { message?: string | null; reason?: string | null; actorId?: string | null } = {}): Promise<boolean> {
  if (!invite.email) return false
  const orgId = auction.organizationId
  const [inquiry, organization, person] = await Promise.all([
    prisma.supplierInquiry.findUniqueOrThrow({ where: { id: auction.inquiryId }, select: { lang: true, dueAt: true } }), prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true, settings: true } }),
    auction.createdById ? prisma.user.findFirst({ where: { id: auction.createdById, organizationId: orgId }, select: { name: true } }) : null,
  ])
  const lang = inquiryLang(inquiry.lang), zone = organizationTimezone(organization.settings) ?? "Asia/Baku"
  const letter = auctionLetter(kind, { lang, buyer: buyerOf(organization).name, number: auctionNumber(auction.seq), title: auction.title, start: hourText(auction.startAt, lang, zone), end: hourText(inquiry.dueAt, lang, zone), link: linkOf(invite.token, lang), person: person?.name ?? null, message: more.message, reason: more.reason })
  return sendEmail({ to: invite.email, ...letter, organizationId: orgId, sentBy: more.actorId ?? undefined, transactional: true }).then((result: { success?: boolean }) => result.success === true, () => false)
}

export type AuctionAct = { act: "decide"; inviteId: string; reason?: string | null } | { act: "cancel"; reason: string }
export async function changeAuction(orgId: string, userId: string, id: string, act: AuctionAct, now = new Date()): Promise<{ order?: string }> {
  const settings = (await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { settings: true } })).settings
  const reason = act.reason?.trim() || null
  const done = await prisma.$transaction(async (tx: Tx) => {
    await tx.$queryRaw`SELECT "id" FROM "procurement_auctions" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
    const auction = await tx.procurementAuction.findFirst({ where: { id, organizationId: orgId } })
    if (!auction) throw new InquiryRefusal("NOT_FOUND", 404)
    // A bid and the decision meet at the row of the asking.
    const [{ dueAt }] = await tx.$queryRaw<{ dueAt: Date }[]>`SELECT "dueAt" FROM "supplier_inquiries" WHERE "id" = ${auction.inquiryId} FOR UPDATE`
    const rows = await bidsOf(tx, auction), stage = auctionStage({ status: auction.status, startAt: auction.startAt, endsAt: dueAt, bids: rows.length }, now.getTime())
    if (act.act === "cancel") {
      if (stage === "decided" || stage === "cancelled") throw new InquiryRefusal("STAGE", 409)
      if (!reason) throw new InquiryRefusal("REASON_NEEDED", 409)
      await tx.supplierInquiry.update({ where: { id: auction.inquiryId }, data: { status: "cancelled", closedAt: now } })
      return { auction: await tx.procurementAuction.update({ where: { id }, data: { status: "cancelled", reason, closedAt: now, closedById: userId } }), order: null, bidders: [] as string[] }
    }
    if (stage !== "ended") throw new InquiryRefusal("STAGE", 409)
    const table = standings(rows.map(bidOf)), winner = table.find((one) => one.inviteId === act.inviteId)
    if (!winner) throw new InquiryRefusal("NOT_COMPARED", 409)
    if (winner !== table[0] && !reason) throw new InquiryRefusal("REASON_NEEDED", 409)
    const invites: { id: string; supplierId: string }[] = await tx.supplierInquiryInvite.findMany({ where: { inquiryId: auction.inquiryId }, select: { id: true, supplierId: true } }), supplierId = invites.find((one) => one.id === winner.inviteId)!.supplierId
    const block = (await supplierBlocks(tx, orgId, [supplierId], settings)).get(supplierId)
    if (block) throw new InquiryRefusal(block, 409)
    const request = await tx.purchaseRequest.findUniqueOrThrow({ where: { id: auction.requestId }, include: { items: { orderBy: { sortOrder: "asc" } } } })
    // The last words stay with the request as offers: they are compared later like any others.
    const quotes = new Map<string, string>()
    for (const one of table) {
      const items = rows.filter((row) => row.inviteId === one.inviteId).at(-1)!.items as unknown as BidItem[]
      quotes.set(one.inviteId, (await tx.supplierQuote.create({ data: { organizationId: orgId, requestId: auction.requestId, supplierId: invites.find((invite) => invite.id === one.inviteId)!.supplierId, inviteId: one.inviteId, currency: auction.currency, items: { create: items.map((item) => ({ organizationId: orgId, requestItemId: item.requestItemId, quantity: new Prisma.Decimal(item.quantity), unitPrice: new Prisma.Decimal(item.unitPrice) })) } }, select: { id: true } })).id)
    }
    const items = rows.filter((row) => row.inviteId === winner.inviteId).at(-1)!.items as unknown as BidItem[]
    type Item = { id: string; name: string; unit: string | null; dealLineItemId: string | null }
    const order = await insertOrder(tx, { orgId, userId, supplierId, requestId: request.id, dealId: request.dealId, quoteId: quotes.get(winner.inviteId)!, departmentId: request.departmentId, category: request.category, currency: auction.currency, expectedDeliveryAt: null, note: null, data: { auction: auctionNumber(auction.seq) },
      lines: items.map((item) => { const own = (request.items as Item[]).find((one) => one.id === item.requestItemId)!; return { name: own.name, unit: own.unit, quantity: item.quantity, unitPrice: item.unitPrice, requestItemId: own.id, dealLineItemId: own.dealLineItemId } }) })
    await tx.supplierInquiry.updateMany({ where: { id: auction.inquiryId, status: "open" }, data: { status: "closed", closedAt: now } })
    return { auction: await tx.procurementAuction.update({ where: { id }, data: { status: "decided", winnerInviteId: winner.inviteId, reason, orderId: order.id, closedAt: now, closedById: userId } }), order: order.id, bidders: table.map((one) => one.inviteId) }
  })
  logAudit(orgId, act.act, "procurement_auction", id, auctionNumber(done.auction.seq), { newValue: { reason, ...(act.act === "decide" ? { invite: act.inviteId } : {}) }, userId })
  const invites: Invite[] = await prisma.supplierInquiryInvite.findMany({ where: { organizationId: orgId, inquiryId: done.auction.inquiryId, declinedAt: null, ...(act.act === "decide" ? { id: { in: done.bidders } } : {}) } })
  await Promise.all(invites.map((invite) => writeAboutAuction(done.auction, invite, act.act === "cancel" ? "cancelled" : invite.id === done.auction.winnerInviteId ? "won" : "lost", { reason: act.act === "cancel" ? reason : null, actorId: userId })))
  if (done.order) await askForAuctionContract(orgId, id)
  return done.order ? { order: done.order } : {}
}

export async function listAuctions(orgId: string, of: { requestId?: string } = {}, now = new Date()): Promise<AuctionRow[]> {
  const rows: Auction[] = await prisma.procurementAuction.findMany({ where: { organizationId: orgId, ...of }, orderBy: { seq: "desc" }, take: 200 })
  if (!rows.length) return []
  const [inquiries, requests, bids] = await Promise.all([
    prisma.supplierInquiry.findMany({ where: { organizationId: orgId, id: { in: rows.map((one) => one.inquiryId) } }, select: { id: true, dueAt: true, _count: { select: { invites: true } } } }) as Promise<{ id: string; dueAt: Date; _count: { invites: number } }[]>,
    prisma.purchaseRequest.findMany({ where: { organizationId: orgId, id: { in: rows.map((one) => one.requestId) } }, select: { id: true, seq: true } }) as Promise<{ id: string; seq: number }[]>,
    prisma.procurementAuctionBid.groupBy({ by: ["auctionId", "inviteId"], where: { organizationId: orgId, auctionId: { in: rows.map((one) => one.id) } }, _min: { total: true } }) as unknown as Promise<{ auctionId: string; inviteId: string; _min: { total: Prisma.Decimal } }[]>,
  ])
  return rows.map((one) => {
    const inquiry = inquiries.find((row) => row.id === one.inquiryId)!, own = bids.filter((bid) => bid.auctionId === one.id)
    return { id: one.id, number: auctionNumber(one.seq), title: one.title, startAt: one.startAt.toISOString(), endsAt: inquiry.dueAt.toISOString(), stage: auctionStage({ status: one.status, startAt: one.startAt, endsAt: inquiry.dueAt, bids: own.length }, now.getTime()), asked: inquiry._count.invites, bidders: own.length, best: own.length ? Math.min(...own.map((bid) => Number(bid._min.total))) : null, currency: one.currency, request: { id: one.requestId, number: procurementNumber("request", requests.find((row) => row.id === one.requestId)?.seq ?? 0) } }
  })
}

export async function readAuction(orgId: string, id: string, who: { write: boolean; sums: boolean }, now = new Date()): Promise<AuctionCard | null> {
  const auction = await prisma.procurementAuction.findFirst({ where: { id, organizationId: orgId } })
  if (!auction) return null
  const [[row], inquiry, bids, items, organization, people] = await Promise.all([
    listAuctions(orgId, { requestId: auction.requestId }, now).then((rows) => rows.filter((one) => one.id === id)), prisma.supplierInquiry.findUniqueOrThrow({ where: { id: auction.inquiryId }, include: { invites: { orderBy: { createdAt: "asc" } } } }), bidsOf(prisma, auction),
    prisma.purchaseRequestItem.findMany({ where: { organizationId: orgId, requestId: auction.requestId }, orderBy: { sortOrder: "asc" }, select: { name: true, quantity: true, unit: true } }) as Promise<{ name: string; quantity: Prisma.Decimal; unit: string | null }[]>,
    prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { settings: true } }), prisma.user.findMany({ where: { organizationId: orgId, id: { in: [auction.createdById, auction.closedById].filter((one): one is string => Boolean(one)) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string | null }[]>,
  ])
  const invites = inquiry.invites as Invite[], table = standings(bids.map(bidOf)), ids = invites.map((one) => one.supplierId), person = (one: string | null) => people.find((own) => own.id === one)?.name ?? null
  const [cards, blocks, order] = await Promise.all([
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>, supplierBlocks(prisma, orgId, ids, organization.settings),
    auction.orderId ? prisma.purchaseOrder.findFirst({ where: { id: auction.orderId, organizationId: orgId }, select: { id: true, seq: true } }) : null,
  ])
  const nameOf = (inviteId: string) => cards.find((card) => card.id === invites.find((one) => one.id === inviteId)?.supplierId)?.name ?? "—"
  // From the lowest price of the first words to the lowest of all: what the auction itself brought.
  const start = table.length ? Math.min(...table.map((one) => one.first)) : null, lang = inquiryLang(inquiry.lang)
  return {
    ...row, ...(who.sums ? {} : { best: null }), now: now.toISOString(), inquiryId: auction.inquiryId, stepPct: Number(auction.stepPct), extendMinutes: auction.extendMinutes, extended: auction.extended, saved: who.sums && start !== null ? Math.round((start - table[0].total) * 100) / 100 : null,
    createdBy: person(auction.createdById), closedBy: person(auction.closedById), closedAt: auction.closedAt?.toISOString() ?? null, reason: auction.reason, order: order ? { id: order.id, number: procurementNumber("order", order.seq) } : null, contract: auction.orderId ? (await contractStandings(orgId, [`auction:${id}`])).get(`auction:${id}`) ?? null : null,
    items: items.map((one) => ({ name: one.name, quantity: Number(one.quantity), unit: one.unit })),
    suppliers: invites.map((one) => { const place = table.findIndex((own) => own.inviteId === one.id), own = table[place]; return { inviteId: one.id, supplierId: one.supplierId, name: nameOf(one.id), email: one.email, phone: one.phone, opened: one.openedAt !== null, declined: one.declinedAt !== null, link: who.write && who.sums ? linkOf(one.token, lang) : null, total: who.sums && own ? own.total : null, first: who.sums && own ? own.first : null, bids: own?.count ?? 0, place: own ? place + 1 : null, won: auction.winnerInviteId === one.id, block: blocks.get(one.supplierId) ?? null } }).sort((a, b) => (a.place ?? 999) - (b.place ?? 999)),
    history: who.sums ? bids.map((one) => ({ at: one.createdAt.toISOString(), total: Number(one.total), name: nameOf(one.inviteId) })) : [],
  }
}
