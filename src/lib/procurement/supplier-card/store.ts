/**
 * The card of a supplier — the company's side (docs/module-plans/procurement-merge.md, stage 5): the decision to work with them,
 * the check in the tax registry, their papers, the prices agreed with them and an order by those prices.
 */
import { randomBytes } from "node:crypto"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { sendEmail } from "@/lib/email"
import { checkRateLimit } from "@/lib/rate-limit"
import { checkRows, questionsOf, unknownOf } from "@/lib/clm/counterparty-check"
import { readTaxChecks, saveTaxCheck, type StoredTaxCheck } from "@/lib/clm/counterparty-check-store"
import { bakuDay, checkTaxpayer } from "@/lib/companies/az-taxpayer-check"
import { RegistryUnavailableError, voenInput } from "@/lib/companies/az-taxpayer-registry"
import { companyToday } from "@/lib/procurement/budget/store"
import { buyerOf, dayOf, publicBase } from "@/lib/procurement/company"
import { insertOrder } from "@/lib/procurement/create-order"
import { removeProcurementFiles, storeProcurementFile, type IncomingFile } from "@/lib/procurement/files"
import { inquiryLang, type InquiryLang } from "@/lib/procurement/inquiry/rules"
import { InquiryRefusal } from "@/lib/procurement/inquiry/store"
import { procurementNumber } from "@/lib/procurement/numbering"
import { SUPPLIER_CATEGORY } from "@/lib/procurement/suppliers"
import { saleOfRequest } from "@/lib/procurement/auction/running"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { supplierBlocks } from "./block"
import { papersLetter } from "./letter"
import { MAX_PAPER_FILES, blockOf, coveredBy, doubtsOf, isAsked, onlyApprovedOf, paperState, priceFor, ratingOf, same, supplierGroup, type Decision, type Doubt, type PaperKind, type PaperState, type PastOrder, type PastPrice, type Rating, type StandingPrice, type SupplierBlock, type SupplierGroup } from "./rules"

type Tx = Prisma.TransactionClient
type Db = Tx | typeof prisma
type Paper = Prisma.ProcurementSupplierPaperGetPayload<object>
const YEAR = 365 * 86_400_000
const iso = (value: Date | null) => value?.toISOString() ?? null
export const dayText = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null
export const asDay = (value: string) => new Date(`${value}T00:00:00Z`)
export const papersLink = (token: string, lang: string) => `${publicBase()}/supplier/papers/${token}?lang=${lang}`
export const factsOf = (paper: Paper) => ({ sentAt: iso(paper.sentAt), acceptedAt: iso(paper.acceptedAt), refusedReason: paper.refusedReason, validUntil: dayText(paper.validUntil), wantedAt: iso(paper.wantedAt) })

/** Orders and offered prices of the last year, for the stars. */
async function ratingsOf(orgId: string, supplierIds: readonly string[], today: string, zone: string, now: Date): Promise<Map<string, Rating>> {
  const since = new Date(now.getTime() - YEAR), ids = [...supplierIds]
  const [orders, requests] = await Promise.all([
    prisma.purchaseOrder.findMany({ where: { organizationId: orgId, supplierId: { in: ids }, createdAt: { gte: since }, status: { in: ["sent", "in_production", "in_transit", "partially_received", "received"] } }, select: { supplierId: true, status: true, expectedDeliveryAt: true, receivedAt: true, qualityMark: true }, take: 5000 }) as Promise<{ supplierId: string; status: string; expectedDeliveryAt: Date | null; receivedAt: Date | null; qualityMark: number | null }[]>,
    prisma.supplierQuote.findMany({ where: { organizationId: orgId, supplierId: { in: ids }, createdAt: { gte: since } }, select: { requestId: true }, distinct: ["requestId"], take: 2000 }) as Promise<{ requestId: string }[]>,
  ])
  // Beside whom they offered: every price of the same requests, whoever's it is.
  const quotes: { supplierId: string; currency: string; items: { requestItemId: string; unitPrice: Prisma.Decimal }[] }[] = requests.length ? await prisma.supplierQuote.findMany({ where: { organizationId: orgId, requestId: { in: requests.map((one) => one.requestId) } }, select: { supplierId: true, currency: true, items: { select: { requestItemId: true, unitPrice: true } } } }) : []
  const prices: PastPrice[] = quotes.flatMap((quote) => quote.items.map((item) => ({ supplierId: quote.supplierId, currency: quote.currency, itemId: item.requestItemId, price: Number(item.unitPrice) })))
  const past = (id: string): PastOrder[] => orders.filter((one) => one.supplierId === id).map((one) => ({ expected: dayText(one.expectedDeliveryAt), received: one.receivedAt && dayOf(one.receivedAt, zone), closed: one.status === "received", mark: one.qualityMark }))
  return new Map(ids.map((id) => [id, ratingOf(id, past(id), prices, today)]))
}

export interface SupplierRow { id: string; name: string; voen: string | null; email: string | null; phone: string | null; city: string | null; group: SupplierGroup; decision: Decision | null; stars: number | null; orders: number; expiring: boolean }
/** What the list shows beside a name. */
export async function withStanding<T extends { id: string; voen: string | null }>(orgId: string, suppliers: readonly T[], now = new Date()): Promise<(T & Pick<SupplierRow, "group" | "decision" | "stars" | "orders" | "expiring">)[]> {
  if (!suppliers.length) return []
  const ids = suppliers.map((one) => one.id), zone = await zoneOf(orgId), today = dayOf(now, zone)
  const [cards, papers, checks, ratings, counts] = await Promise.all([
    prisma.procurementSupplier.findMany({ where: { organizationId: orgId, supplierId: { in: ids } }, select: { supplierId: true, decision: true } }) as Promise<{ supplierId: string; decision: Decision | null }[]>,
    prisma.procurementSupplierPaper.findMany({ where: { organizationId: orgId, supplierId: { in: ids } } }) as Promise<Paper[]>,
    readTaxChecks(orgId, suppliers.flatMap((one) => one.voen ?? [])),
    ratingsOf(orgId, ids, today, zone, now),
    prisma.purchaseOrder.groupBy({ by: ["supplierId"], where: { organizationId: orgId, supplierId: { in: ids }, status: { not: "cancelled" } }, _count: { _all: true } }) as unknown as Promise<{ supplierId: string; _count: { _all: number } }[]>,
  ])
  return suppliers.map((one) => {
    const states = papers.filter((paper) => paper.supplierId === one.id).map((paper) => paperState(factsOf(paper), today)), decision = cards.find((card) => card.supplierId === one.id)?.decision ?? null
    return { ...one, decision, group: supplierGroup({ decision, checked: Boolean(one.voen && checks.has(one.voen)), papers: states }), stars: ratings.get(one.id)!.stars, orders: counts.find((count) => count.supplierId === one.id)?._count._all ?? 0, expiring: states.some((state) => state === "expiring" || state === "expired") }
  })
}

async function zoneOf(orgId: string): Promise<string> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  return organizationTimezone(org?.settings) ?? "Asia/Baku"
}
const CONTACT = { id: true, name: true, voen: true, director: true, phone: true, email: true, website: true, address: true, city: true, description: true, status: true } as const
export interface SupplierContact { id: string; name: string; voen: string | null; director: string | null; phone: string | null; email: string | null; website: string | null; address: string | null; city: string | null; description: string | null; status: string }
const supplierOf = (orgId: string, id: string): Promise<SupplierContact | null> => prisma.company.findFirst({ where: { id, organizationId: orgId, category: SUPPLIER_CATEGORY }, select: CONTACT })

export interface SupplierPaper { id: string; kind: PaperKind; name: string; state: PaperState; asked: boolean; bySupplier: boolean; sentAt: string | null; validUntil: string | null; refusedReason: string | null; files: { id: string; name: string }[] }
export interface SupplierCard extends SupplierContact {
  group: SupplierGroup; decision: Decision | null; decisionReason: string | null; decidedAt: string | null; decidedBy: string | null; doubts: Doubt[]; block: SupplierBlock | null
  check: StoredTaxCheck | null; papers: SupplierPaper[]; papersLink: string | null; papersAskedAt: string | null; papersEmailedAt: string | null; papersOpenedAt: string | null
  rating: Rating; prices: (StandingPrice & { expired: boolean })[]
  /** What was bought before and at what price: a price is agreed from it with one press. */
  bought: { name: string; unit: string | null; price: number; currency: string }[]
  orders: { id: string; number: string; status: string; currency: string; totalAmount: number; at: string; mark: number | null }[]
  spend: { currency: string; totalAmount: number }[]; today: string
}

export async function readSupplierCard(orgId: string, id: string, who: { write: boolean }, now = new Date()): Promise<SupplierCard | null> {
  const supplier = await supplierOf(orgId, id)
  if (!supplier) return null
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { settings: true } })
  const zone = organizationTimezone(org.settings) ?? "Asia/Baku", today = dayOf(now, zone)
  const [card, papers, checks, ratings, prices, orders, spend] = await Promise.all([
    prisma.procurementSupplier.findUnique({ where: { organizationId_supplierId: { organizationId: orgId, supplierId: id } } }),
    prisma.procurementSupplierPaper.findMany({ where: { organizationId: orgId, supplierId: id }, orderBy: { createdAt: "asc" } }) as Promise<Paper[]>,
    readTaxChecks(orgId, supplier.voen ? [supplier.voen] : []), ratingsOf(orgId, [id], today, zone, now), standingPrices(orgId, { supplierId: id }),
    prisma.purchaseOrder.findMany({ where: { organizationId: orgId, supplierId: id }, orderBy: { seq: "desc" }, take: 30, select: { id: true, seq: true, status: true, currency: true, totalAmount: true, createdAt: true, qualityMark: true, items: { select: { name: true, unit: true, unitPrice: true } } } }) as Promise<{ id: string; seq: number; status: string; currency: string; totalAmount: Prisma.Decimal; createdAt: Date; qualityMark: number | null; items: { name: string; unit: string | null; unitPrice: Prisma.Decimal }[] }[]>,
    prisma.purchaseOrder.groupBy({ by: ["currency"], where: { organizationId: orgId, supplierId: id, createdAt: { gte: new Date(now.getTime() - YEAR) }, status: { in: ["approved", "sent", "in_production", "in_transit", "partially_received", "received"] } }, _sum: { totalAmount: true } }) as unknown as Promise<{ currency: string; _sum: { totalAmount: Prisma.Decimal | null } }[]>,
  ])
  const files: { id: string; originalName: string; paperId: string | null }[] = papers.length ? await prisma.procurementFile.findMany({ where: { organizationId: orgId, paperId: { in: papers.map((one) => one.id) } }, orderBy: { createdAt: "desc" }, select: { id: true, originalName: true, paperId: true } }) : []
  const person = card?.decidedById ? await prisma.user.findFirst({ where: { id: card.decidedById, organizationId: orgId }, select: { name: true } }) : null
  const check = (supplier.voen && checks.get(supplier.voen)) || null, states = papers.map((one) => paperState(factsOf(one), today)), decision = (card?.decision ?? null) as Decision | null
  const bought = new Map<string, SupplierCard["bought"][number]>()
  for (const order of orders) if (order.status !== "cancelled") for (const item of order.items) { const key = `${item.name.toLocaleLowerCase("az")}|${item.unit ?? ""}`; if (!bought.has(key) && Number(item.unitPrice) > 0) bought.set(key, { name: item.name, unit: item.unit, price: Number(item.unitPrice), currency: order.currency }) }
  return {
    ...supplier, group: supplierGroup({ decision, checked: check !== null, papers: states }), decision, decisionReason: card?.decisionReason ?? null, decidedAt: iso(card?.decidedAt ?? null), decidedBy: person?.name ?? null,
    doubts: doubtsOf({ checked: check !== null, taxBad: (check?.questions ?? 0) > 0, papers: states }), block: blockOf(decision, onlyApprovedOf(org.settings)), check,
    papers: papers.map((one, index) => ({ id: one.id, kind: one.kind as PaperKind, name: one.name, state: states[index], asked: isAsked(factsOf(one), today), bySupplier: one.bySupplier, sentAt: iso(one.sentAt), validUntil: dayText(one.validUntil), refusedReason: one.refusedReason, files: files.filter((file) => file.paperId === one.id).map((file) => ({ id: file.id, name: file.originalName })) })),
    // Whoever holds the link sends papers in the supplier's name: only for those who ask for them.
    papersLink: who.write && card?.papersToken ? papersLink(card.papersToken, card.papersLang) : null, papersAskedAt: iso(card?.papersAskedAt ?? null), papersEmailedAt: iso(card?.papersEmailedAt ?? null), papersOpenedAt: iso(card?.papersOpenedAt ?? null),
    rating: ratings.get(id)!, prices: prices.map((one) => ({ ...one, expired: one.validUntil < today })), bought: [...bought.values()].slice(0, 30),
    orders: orders.map((one) => ({ id: one.id, number: procurementNumber("order", one.seq), status: one.status, currency: one.currency, totalAmount: Number(one.totalAmount), at: one.createdAt.toISOString(), mark: one.qualityMark })),
    spend: spend.map((one) => ({ currency: one.currency, totalAmount: Number(one._sum.totalAmount ?? 0) })), today,
  }
}

const cardRow = (db: Db, orgId: string, supplierId: string) => db.procurementSupplier.upsert({ where: { organizationId_supplierId: { organizationId: orgId, supplierId } }, create: { organizationId: orgId, supplierId }, update: {} })

export interface AskedPaper { kind: PaperKind; name?: string }
export type SupplierAct =
  | { act: "decide"; decision: Decision | null; reason?: string | null } | { act: "check" } | { act: "ask_papers"; papers: AskedPaper[]; email?: string | null; lang?: string }
  | { act: "accept_paper"; paperId: string } | { act: "refuse_paper"; paperId: string; reason: string } | { act: "drop_paper"; paperId: string }
  | { act: "agree_price"; name: string; unit?: string | null; productId?: string | null; price: number; currency: string; validUntil: string } | { act: "drop_price"; priceId: string }
  | { act: "contact"; name?: string; voen?: string | null; director?: string | null; phone?: string | null; email?: string | null; website?: string | null; address?: string | null; city?: string | null; description?: string | null }

export async function changeSupplier(orgId: string, userId: string, id: string, act: SupplierAct, now = new Date()): Promise<{ emailed?: boolean }> {
  const supplier = await supplierOf(orgId, id)
  if (!supplier) throw new InquiryRefusal("NOT_FOUND", 404)
  const said = (value: Record<string, unknown>) => { logAudit(orgId, act.act, "company", id, supplier.name, { newValue: value as Prisma.InputJsonObject, userId }) }
  const today = await companyToday(orgId, now)
  const paperOf = async (paperId: string): Promise<Paper> => { const paper = await prisma.procurementSupplierPaper.findFirst({ where: { id: paperId, organizationId: orgId, supplierId: id } }); if (!paper) throw new InquiryRefusal("NOT_FOUND", 404); return paper }
  switch (act.act) {
    case "decide": {
      const reason = act.reason?.trim() || null
      if (act.decision === "closed" && !reason) throw new InquiryRefusal("REASON_NEEDED", 409)
      if (act.decision === "approved" && !reason) {
        const [papers, checks] = await Promise.all([prisma.procurementSupplierPaper.findMany({ where: { organizationId: orgId, supplierId: id } }) as Promise<Paper[]>, readTaxChecks(orgId, supplier.voen ? [supplier.voen] : [])])
        const check = supplier.voen ? checks.get(supplier.voen) : undefined
        if (doubtsOf({ checked: Boolean(check), taxBad: (check?.questions ?? 0) > 0, papers: papers.map((one) => paperState(factsOf(one), today)) }).length) throw new InquiryRefusal("REASON_NEEDED", 409)
      }
      await cardRow(prisma, orgId, id)
      await prisma.procurementSupplier.update({ where: { organizationId_supplierId: { organizationId: orgId, supplierId: id } }, data: act.decision ? { decision: act.decision, decisionReason: reason, decidedAt: now, decidedById: userId } : { decision: null, decisionReason: null, decidedAt: null, decidedById: null } })
      said({ decision: act.decision, reason })
      return {}
    }
    case "check": {
      if (!supplier.voen) throw new InquiryRefusal("NO_VOEN", 409)
      const kept = (await readTaxChecks(orgId, [supplier.voen])).get(supplier.voen)
      // The registry is a public site: an answer of today without gaps is not asked for again.
      if (kept && bakuDay(new Date(kept.checkedAt)) === bakuDay(now) && unknownOf(checkRows(kept.facts)) === 0) return {}
      if (!checkRateLimit(`supplier-check:${orgId}`, { maxRequests: 20, windowMs: 60_000 })) throw new InquiryRefusal("SLOW", 429)
      try {
        const facts = await checkTaxpayer(supplier.voen)
        if (!facts) throw new InquiryRefusal("NOT_IN_REGISTRY", 404)
        await saveTaxCheck(orgId, userId, facts, now)
        said({ questions: questionsOf(checkRows(facts)) })
      } catch (error) {
        if (error instanceof RegistryUnavailableError) throw new InquiryRefusal("REGISTRY_UNAVAILABLE", 502)
        throw error
      }
      return {}
    }
    case "ask_papers": {
      const email = (act.email === undefined ? supplier.email : act.email)?.trim() || null
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InquiryRefusal("EMAIL", 400)
      if (act.papers.some((one) => one.kind === "other" && !one.name?.trim())) throw new InquiryRefusal("PAPER_NAME", 400)
      await cardRow(prisma, orgId, id)
      const lang = inquiryLang(act.lang)
      await prisma.$transaction(async (tx: Tx) => {
        await tx.$queryRaw`SELECT "id" FROM "procurement_suppliers" WHERE "organizationId" = ${orgId} AND "supplierId" = ${id} FOR UPDATE`
        for (const one of act.papers) {
          const key = { organizationId: orgId, supplierId: id, kind: one.kind, name: one.kind === "other" ? one.name!.trim() : "" }
          await tx.procurementSupplierPaper.upsert({ where: { organizationId_supplierId_kind_name: key }, create: { ...key, wantedAt: now }, update: { wantedAt: now } })
        }
        await tx.procurementSupplier.updateMany({ where: { organizationId: orgId, supplierId: id, papersToken: null }, data: { papersToken: randomBytes(32).toString("hex") } })
        await tx.procurementSupplier.updateMany({ where: { organizationId: orgId, supplierId: id }, data: { papersLang: lang, papersAskedAt: now, papersAskedById: userId, papersEmailedAt: null } })
      })
      said({ papers: act.papers.map((one) => one.name?.trim() || one.kind) })
      return { emailed: await writeAboutPapers(orgId, id, { email, lang, userId, refused: null, now }) }
    }
    case "accept_paper": {
      const paper = await paperOf(act.paperId)
      const done = await prisma.procurementSupplierPaper.updateMany({ where: { id: paper.id, sentAt: paper.sentAt, NOT: { sentAt: null } }, data: { acceptedAt: now, acceptedById: userId, refusedReason: null, wantedAt: null } })
      if (done.count !== 1) throw new InquiryRefusal("PAPER_CHANGED", 409)
      said({ paper: paper.name || paper.kind })
      return {}
    }
    case "refuse_paper": {
      const paper = await paperOf(act.paperId), reason = act.reason.trim()
      if (!reason) throw new InquiryRefusal("REASON_NEEDED", 409)
      const done = await prisma.procurementSupplierPaper.updateMany({ where: { id: paper.id, sentAt: paper.sentAt, NOT: { sentAt: null } }, data: { refusedReason: reason, acceptedAt: null, acceptedById: null, wantedAt: now } })
      if (done.count !== 1) throw new InquiryRefusal("PAPER_CHANGED", 409)
      said({ paper: paper.name || paper.kind, reason })
      const card = await prisma.procurementSupplier.findUnique({ where: { organizationId_supplierId: { organizationId: orgId, supplierId: id } }, select: { papersToken: true, papersLang: true } })
      return paper.bySupplier && card?.papersToken ? { emailed: await writeAboutPapers(orgId, id, { email: supplier.email, lang: inquiryLang(card.papersLang), userId, refused: { kind: paper.kind as PaperKind, name: paper.name, reason }, now }) } : {}
    }
    case "drop_paper": {
      const paper = await paperOf(act.paperId)
      const files: { fileName: string }[] = await prisma.procurementFile.findMany({ where: { organizationId: orgId, paperId: paper.id }, select: { fileName: true } })
      await prisma.procurementSupplierPaper.delete({ where: { id: paper.id } })
      await removeProcurementFiles(orgId, files.map((one) => one.fileName))
      said({ paper: paper.name || paper.kind })
      return {}
    }
    case "agree_price": {
      const name = act.name.trim(), unit = act.unit?.trim() || null
      if (act.validUntil < today) throw new InquiryRefusal("PRICE_DAY", 400)
      if (act.productId && !(await prisma.product.count({ where: { id: act.productId, organizationId: orgId } }))) throw new InquiryRefusal("NOT_FOUND", 404)
      await cardRow(prisma, orgId, id)
      await prisma.$transaction(async (tx: Tx) => {
        await tx.$queryRaw`SELECT "id" FROM "procurement_suppliers" WHERE "organizationId" = ${orgId} AND "supplierId" = ${id} FOR UPDATE`
const standing: { id: string; name: string; unit: string | null }[] = await tx.procurementAgreedPrice.findMany({ where: { organizationId: orgId, supplierId: id, closedAt: null }, select: { id: true, name: true, unit: true } })
        await tx.procurementAgreedPrice.updateMany({ where: { id: { in: standing.filter((one) => same(one.name, name) && same(one.unit, unit)).map((one) => one.id) } }, data: { closedAt: now } })
        await tx.procurementAgreedPrice.create({ data: { organizationId: orgId, supplierId: id, name, unit, productId: act.productId ?? null, price: new Prisma.Decimal(act.price), currency: act.currency, validUntil: asDay(act.validUntil), createdById: userId, createdAt: now } })
      })
      said({ name, price: act.price, currency: act.currency, validUntil: act.validUntil })
      return {}
    }
    case "drop_price": {
      const done = await prisma.procurementAgreedPrice.updateMany({ where: { id: act.priceId, organizationId: orgId, supplierId: id, closedAt: null }, data: { closedAt: now } })
      if (done.count !== 1) throw new InquiryRefusal("NOT_FOUND", 404)
      said({ priceId: act.priceId })
      return {}
    }
    case "contact": {
      const { voen, name, director, phone, email, website, address, city, description } = act, rest = { name, director, phone, email, website, address, city, description }
      const read = voen === undefined ? null : voenInput(voen ?? undefined)
      if (read && !read.ok) throw new InquiryRefusal("INVALID_VOEN", 400)
      const data = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined).map(([key, value]) => [key, typeof value === "string" ? value.trim() || null : value]))
      if ("name" in data && !data.name) throw new InquiryRefusal("NAME_NEEDED", 400)
      await prisma.company.update({ where: { id }, data: { ...data, ...(read ? { voen: read.value } : {}) } })
      logAudit(orgId, "update", "company", id, supplier.name, { oldValue: supplier as unknown as Prisma.InputJsonObject, newValue: { ...data, ...(read ? { voen: read.value } : {}) } as Prisma.InputJsonObject, userId })
      return {}
    }
  }
}

async function writeAboutPapers(orgId: string, supplierId: string, of: { email: string | null; lang: InquiryLang; userId: string; refused: { kind: PaperKind; name: string; reason: string } | null; now: Date }): Promise<boolean> {
  if (!of.email) return false
  const today = await companyToday(orgId, of.now)
  const [organization, person, card, papers] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true, settings: true } }), prisma.user.findFirst({ where: { id: of.userId, organizationId: orgId }, select: { name: true } }),
    prisma.procurementSupplier.findUniqueOrThrow({ where: { organizationId_supplierId: { organizationId: orgId, supplierId } }, select: { papersToken: true } }), prisma.procurementSupplierPaper.findMany({ where: { organizationId: orgId, supplierId }, orderBy: { createdAt: "asc" } }) as Promise<Paper[]>,
  ])
  const letter = papersLetter({ lang: of.lang, buyer: buyerOf(organization).name, person: person?.name ?? null, link: papersLink(card.papersToken!, of.lang), refused: of.refused, papers: papers.filter((one) => isAsked(factsOf(one), today)).map((one) => ({ kind: one.kind as PaperKind, name: one.name })) })
  const sent = await sendEmail({ to: of.email, ...letter, organizationId: orgId, sentBy: of.userId, transactional: true }).then((result: { success?: boolean }) => result.success === true, () => false)
  if (sent) await prisma.procurementSupplier.updateMany({ where: { organizationId: orgId, supplierId }, data: { papersEmailedAt: of.now } })
  return sent
}

/** A file is put to a paper by whoever holds it: the supplier at their link, or a person here — then it is looked at already. */
export async function putPaper(orgId: string, paperId: string, file: IncomingFile, of: { validUntil: string | null; userId: string | null; now: Date }): Promise<Paper | "TOO_MANY"> {
  const fileName = await storeProcurementFile(orgId, file)
  const row = await prisma.$transaction(async (tx: Tx) => {
    await tx.$queryRaw`SELECT "id" FROM "procurement_supplier_papers" WHERE "id" = ${paperId} AND "organizationId" = ${orgId} FOR UPDATE`
    if (await tx.procurementFile.count({ where: { organizationId: orgId, paperId } }) >= MAX_PAPER_FILES) return null
    await tx.procurementFile.create({ data: { organizationId: orgId, paperId, fileName, originalName: file.name, fileSize: file.bytes.length, mimeType: file.mimeType, uploadedById: of.userId, createdAt: of.now } })
    return tx.procurementSupplierPaper.update({ where: { id: paperId }, data: { sentAt: of.now, bySupplier: !of.userId, validUntil: of.validUntil ? asDay(of.validUntil) : null, acceptedAt: of.userId ? of.now : null, acceptedById: of.userId, refusedReason: null, wantedAt: null, expiryToldAt: null } })
  }).catch(async (error: unknown) => { await removeProcurementFiles(orgId, [fileName]); throw error })
  if (!row) { await removeProcurementFiles(orgId, [fileName]); return "TOO_MANY" }
  return row
}
/** «Özüm əlavə edim»: the paper came by post or in a messenger. */
export async function addPaper(orgId: string, userId: string, supplierId: string, asked: AskedPaper, file: IncomingFile, validUntil: string | null, now = new Date()): Promise<void> {
  const supplier = await supplierOf(orgId, supplierId)
  if (!supplier) throw new InquiryRefusal("NOT_FOUND", 404)
  const name = asked.kind === "other" ? asked.name?.trim() ?? "" : ""
  if (asked.kind === "other" && !name) throw new InquiryRefusal("PAPER_NAME", 400)
  const key = { organizationId: orgId, supplierId, kind: asked.kind, name }
  const paper = await prisma.procurementSupplierPaper.upsert({ where: { organizationId_supplierId_kind_name: key }, create: { ...key, wantedAt: now }, update: {} })
  if (await putPaper(orgId, paper.id, file, { validUntil, userId, now }) === "TOO_MANY") throw new InquiryRefusal("TOO_MANY", 409)
  logAudit(orgId, "file_added", "company", supplierId, supplier.name, { newValue: { paper: name || asked.kind, file: file.name }, userId })
}

type PriceRow = Prisma.ProcurementAgreedPriceGetPayload<object>
export async function standingPrices(orgId: string, of: { supplierId?: string } = {}): Promise<StandingPrice[]> {
  const rows: PriceRow[] = await prisma.procurementAgreedPrice.findMany({ where: { organizationId: orgId, closedAt: null, ...of }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 2000 })
  return rows.map((one) => ({ id: one.id, supplierId: one.supplierId, name: one.name, unit: one.unit, productId: one.productId, price: Number(one.price), currency: one.currency, validUntil: dayText(one.validUntil)! }))
}

export interface AgreedOffer { supplierId: string; supplier: string; currency: string; totalAmount: number }
/** A request every line of which has an agreed price is ordered with one press; closed suppliers are not offered. */
export async function agreedFor(orgId: string, items: readonly { id: string; name: string; unit: string | null; productId?: string | null; quantity: unknown }[], settings: unknown, now = new Date()): Promise<AgreedOffer[]> {
  const prices = await standingPrices(orgId)
  if (!prices.length) return []
  const found = coveredBy(items.map((item) => ({ id: item.id, name: item.name, unit: item.unit, productId: item.productId ?? null, quantity: Number(item.quantity) })), prices, await companyToday(orgId, now))
  if (!found.length) return []
  const ids = found.map((one) => one.supplierId)
  const [names, blocks] = await Promise.all([prisma.company.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>, supplierBlocks(prisma, orgId, ids, settings)])
  return found.filter((one) => !blocks.has(one.supplierId)).slice(0, 5).map((one) => ({ supplierId: one.supplierId, supplier: names.find((name) => name.id === one.supplierId)?.name ?? "—", currency: one.currency, totalAmount: one.total }))
}

/** An order by agreed prices: of a whole request, or of what is chosen on the supplier's card. The prices are read here, not sent. */
export async function orderByPrices(orgId: string, userId: string, supplierId: string, of: { requestId: string } | { lines: { priceId: string; quantity: number }[] }, now = new Date()): Promise<{ id: string; number: string }> {
  const supplier = await supplierOf(orgId, supplierId)
  if (!supplier) throw new InquiryRefusal("NOT_FOUND", 404)
  const settings = (await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { settings: true } })).settings
  const block = (await supplierBlocks(prisma, orgId, [supplierId], settings)).get(supplierId)
  if (block) throw new InquiryRefusal(block, 409)
  const today = await companyToday(orgId, now), prices = (await standingPrices(orgId, { supplierId })).filter((one) => one.validUntil >= today)
  const base = { orgId, userId, supplierId, quoteId: null, note: null, expectedDeliveryAt: null, data: { agreed: true } }
  let order: { id: string; seq: number }
  if ("requestId" in of) {
    const request = await prisma.purchaseRequest.findFirst({ where: { id: of.requestId, organizationId: orgId }, include: { items: { orderBy: { sortOrder: "asc" } } } })
    if (!request) throw new InquiryRefusal("NOT_FOUND", 404)
    if (["draft", "closed", "cancelled"].includes(request.status)) throw new InquiryRefusal("REQUEST_NOT_OPEN", 409)
    const sale = await saleOfRequest(prisma, orgId, request.id, now)
    if (sale) throw new InquiryRefusal(sale, 409)
    const lines = request.items.map((item: { id: string; name: string; unit: string | null; productId: string | null; quantity: Prisma.Decimal; dealLineItemId: string | null }) => ({ item, price: priceFor({ id: item.id, name: item.name, unit: item.unit, productId: item.productId, quantity: Number(item.quantity) }, prices) })) as { item: { id: string; name: string; unit: string | null; quantity: Prisma.Decimal; dealLineItemId: string | null }; price: StandingPrice | null }[]
    if (!lines.length || lines.some((line) => !line.price) || new Set(lines.map((line) => line.price!.currency)).size > 1) throw new InquiryRefusal("PRICES_CHANGED", 409)
    order = await prisma.$transaction(async (tx: Tx) => {
      // Two presses are one order.
      await tx.$queryRaw`SELECT "id" FROM "purchase_requests" WHERE "id" = ${request.id} AND "organizationId" = ${orgId} FOR UPDATE`
      if (await tx.purchaseOrder.count({ where: { organizationId: orgId, requestId: request.id, status: { not: "cancelled" } } })) throw new InquiryRefusal("ALREADY_ORDERED", 409)
      return insertOrder(tx, { ...base, requestId: request.id, dealId: request.dealId, departmentId: request.departmentId, category: request.category, currency: lines[0].price!.currency, lines: lines.map(({ item, price }) => ({ name: item.name, unit: item.unit, quantity: Number(item.quantity), unitPrice: price!.price, requestItemId: item.id, dealLineItemId: item.dealLineItemId })) })
    })
  } else {
    const lines = of.lines.map((line) => ({ line, price: prices.find((one) => one.id === line.priceId) }))
    if (!lines.length || lines.some((one) => !one.price)) throw new InquiryRefusal("PRICES_CHANGED", 409)
    if (new Set(lines.map((one) => one.price!.currency)).size > 1) throw new InquiryRefusal("TWO_CURRENCIES", 409)
    order = await prisma.$transaction((tx: Tx) => insertOrder(tx, { ...base, requestId: null, dealId: null, departmentId: null, category: null, currency: lines[0].price!.currency, lines: lines.map(({ line, price }) => ({ name: price!.name, unit: price!.unit, quantity: line.quantity, unitPrice: price!.price })) }))
  }
  const number = procurementNumber("order", order.seq)
  logAudit(orgId, "create", "purchase_order", order.id, number, { newValue: { supplierId, by: "agreed_prices", ...("requestId" in of ? { requestId: of.requestId } : {}) }, userId })
  return { id: order.id, number }
}
