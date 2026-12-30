/**
 * A sealed tender — the company's side (docs/module-plans/procurement-merge.md, stage 4). It is an asking of prices of kind
 * `sealed`: the invitations, the reminders and the supplier's link are the same. Every change goes under the lock of the tender's
 * row and leaves an event that nobody rewrites; letters go after the commit.
 */
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { sendEmail } from "@/lib/email"
import { approvalAmount } from "@/lib/procurement/approval-amount"
import { buyerOf, dayOf } from "@/lib/procurement/company"
import { insertOrder } from "@/lib/procurement/create-order"
import { InquiryRefusal, askSuppliers, dueMoment, dueText, fileCard, linkOf, type AskedSupplier } from "@/lib/procurement/inquiry/store"
import { inquiryLang, inviteState, type InquiryCard, type Offer } from "@/lib/procurement/inquiry/rules"
import { procurementNumber } from "@/lib/procurement/numbering"
import { formatDate } from "@/lib/format-date"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { supplierBlocks } from "@/lib/procurement/supplier-card/block"
import { auctionHolds } from "@/lib/procurement/auction/running"
import { askForTenderContracts, contractStandings, takeBackContracts, tenderKey, type ContractStanding } from "@/lib/procurement/contracts"
import { readAskedQuestions, type Answers, type AskedQuestion } from "@/lib/procurement/questions"
import { tenderLetter, type TenderLetterKind } from "./letter"
import { awardProblem, isUnsealed, rankLot, stageNow, tenderNumber, tenderProblem, type AwardAsked, type LotRow, type TenderBid, type TenderCriterion, type TenderLot, type TenderStage } from "./rules"
import { unsealOffer } from "./seal"

type Tx = Prisma.TransactionClient
type Tender = Prisma.ProcurementTenderGetPayload<object>
type Bid = Prisma.ProcurementTenderBidGetPayload<object>
type Invite = Prisma.SupplierInquiryInviteGetPayload<object>
const DAY = 86_400_000
const zoneOf = (settings: unknown) => organizationTimezone(settings) ?? "Asia/Baku"
export const lotsOf = (tender: { lots: unknown }) => tender.lots as TenderLot[]
export const criteriaOf = (tender: { criteria: unknown }) => tender.criteria as TenderCriterion[]
export const askedOf = (tender: { questions: unknown }) => tender.questions as AskedQuestion[]
export const tenderEvent = (tx: Tx | typeof prisma, tender: { id: string; organizationId: string }, kind: string, actorId: string | null, data?: Record<string, unknown>, at?: Date) =>
  tx.procurementTenderEvent.create({ data: { organizationId: tender.organizationId, tenderId: tender.id, kind, actorId, ...(data ? { data: data as Prisma.InputJsonValue } : {}), ...(at ? { createdAt: at } : {}) } })

/** From which sum an order must come from a tender, in the company's currency; null — the company did not say. */
export function tenderFrom(settings: unknown): number | null {
  const value = ((settings as { procurement?: { tenderFrom?: unknown } } | null)?.procurement)?.tenderFrom
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null
}

export interface NewTender { requestId: string; title: string; lots: TenderLot[]; criteria: TenderCriterion[]; questions?: unknown; pauseDays: number; suppliers: AskedSupplier[]; dueDay: string; message?: string | null; lang?: unknown }
export async function createTender(orgId: string, userId: string, input: NewTender, now = new Date()): Promise<{ id: string; invited: number; emailed: number }> {
  const items: { id: string }[] = await prisma.purchaseRequestItem.findMany({ where: { organizationId: orgId, requestId: input.requestId }, select: { id: true } })
  if (!items.length) throw new InquiryRefusal("NOT_FOUND", 404)
  const problem = tenderProblem(input.lots, input.criteria, items.map((one) => one.id))
  if (problem) throw new InquiryRefusal(problem, 400)
  const asked = readAskedQuestions(input.questions ?? [])
  if (!asked) throw new InquiryRefusal("QUESTIONS", 400)
  if (input.suppliers.length < 2) throw new InquiryRefusal("TWO_SUPPLIERS", 400)
  const currency = await resolveOrgDefaultCurrency(orgId)
  let id = ""
  const made = await askSuppliers({ orgId, userId, requestId: input.requestId, suppliers: input.suppliers, dueDay: input.dueDay, message: input.message, lang: input.lang, now, own: { kind: "sealed", make: async (tx, inquiryId, dueAt) => {
    const auction = await auctionHolds(tx, orgId, input.requestId, now)
    if (auction) throw new InquiryRefusal("AUCTION_RUNS", 409)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`procurement-tender:${orgId}`})::bigint)`
    const seq = ((await tx.procurementTender.aggregate({ where: { organizationId: orgId }, _max: { seq: true } }))._max.seq ?? 0) + 1
    const tender = await tx.procurementTender.create({ data: { organizationId: orgId, inquiryId, requestId: input.requestId, seq, title: input.title.trim(), lots: input.lots as unknown as Prisma.InputJsonValue, criteria: input.criteria as unknown as Prisma.InputJsonValue, questions: asked as unknown as Prisma.InputJsonValue, currency, pauseDays: input.pauseDays, createdById: userId, createdAt: now } })
    id = tender.id
    await tenderEvent(tx, tender, "created", userId, { suppliers: input.suppliers.length, dueAt: dueAt.toISOString() }, now)
  } } })
  return { id, invited: made.invited, emailed: made.emailed }
}

/** The same letter to everybody invited, or to those `only` names; what the mailer says does not stop the tender. */
export async function writeToAll(tender: Tender, kind: TenderLetterKind, more: { only?: (invite: Invite) => boolean; of?: (invite: Invite) => { kind?: TenderLetterKind; lots?: string[] }; message?: string | null; pause?: Date | null; reason?: string | null; seal?: string; when?: Date }): Promise<number> {
  const orgId = tender.organizationId
  const [inquiry, organization] = await Promise.all([
    prisma.supplierInquiry.findUniqueOrThrow({ where: { id: tender.inquiryId }, include: { invites: true } }), prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true, settings: true } }),
  ])
  const person = tender.createdById ? await prisma.user.findFirst({ where: { id: tender.createdById, organizationId: orgId }, select: { name: true } }) : null
  const lang = inquiryLang(inquiry.lang), zone = zoneOf(organization.settings), day = (moment: Date) => dueText(moment, zone, lang)
  const invites = (inquiry.invites as Invite[]).filter((invite) => invite.email && (more.only?.(invite) ?? true))
  const sent = await Promise.all(invites.map(async (invite) => {
    const own = more.of?.(invite) ?? {}
    const letter = tenderLetter(own.kind ?? kind, { lang, buyer: buyerOf(organization).name, number: tenderNumber(tender.seq), title: tender.title, due: day(inquiry.dueAt), link: linkOf(invite.token, lang), person: person?.name ?? null, message: more.message, seal: more.seal, lots: own.lots, pause: more.pause ? day(more.pause) : null, reason: more.reason,
      when: more.when ? formatDate(more.when, lang, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: zone }) : undefined })
    return sendEmail({ to: invite.email!, ...letter, organizationId: orgId, transactional: true }).then((result: { success?: boolean }) => result.success === true, () => false)
  }))
  return sent.filter(Boolean).length
}

// ─── The change of a tender ──────────────────────────────────────────────────

export type TenderAct =
  | { act: "extend"; dueDay: string } | { act: "say"; text: string } | { act: "answer"; questionId: string; text: string } | { act: "open" }
  | { act: "stars"; bidId: string; criterionId: string; stars: number } | { act: "out"; bidId: string; reason: string }
  | { act: "decide"; awards: AwardAsked[] } | { act: "withdraw"; reason: string } | { act: "order" } | { act: "cancel"; reason: string }

const need = (text: string): string => { const clean = text.trim(); if (!clean) throw new InquiryRefusal("REASON_NEEDED", 400); return clean }
async function held(tx: Tx, orgId: string, id: string, now: Date): Promise<{ tender: Tender; dueAt: Date; stage: TenderStage }> {
  await tx.$queryRaw`SELECT "id" FROM "procurement_tenders" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
  const tender = await tx.procurementTender.findFirst({ where: { id, organizationId: orgId } })
  if (!tender) throw new InquiryRefusal("NOT_FOUND", 404)
  const rows = await tx.$queryRaw<{ dueAt: Date }[]>`SELECT "dueAt" FROM "supplier_inquiries" WHERE "id" = ${tender.inquiryId} FOR UPDATE`
  return { tender, dueAt: rows[0].dueAt, stage: stageNow(tender, rows[0].dueAt, now) }
}
const at = (stage: TenderStage, ...fit: TenderStage[]) => { if (!fit.includes(stage)) throw new InquiryRefusal("STAGE", 409) }
export const bidOf = (bid: Bid, supplier: string): TenderBid => ({ id: bid.id, supplier, offer: bid.offer as unknown as Offer, rate: bid.rate === null ? null : Number(bid.rate), out: bid.outAt !== null })

/** Rows of every lot, as the card and the decision read them. */
export async function rankAll(db: Tx | typeof prisma, tender: Tender): Promise<Map<string, LotRow[]>> {
  const [bids, scores, items] = await Promise.all([
    db.procurementTenderBid.findMany({ where: { tenderId: tender.id, organizationId: tender.organizationId, openedAt: { not: null } } }) as Promise<Bid[]>,
    db.procurementTenderScore.findMany({ where: { tenderId: tender.id, organizationId: tender.organizationId } }) as Promise<{ bidId: string; criterionId: string; stars: number }[]>,
    db.purchaseRequestItem.findMany({ where: { requestId: tender.requestId, organizationId: tender.organizationId }, select: { id: true, quantity: true } }) as Promise<{ id: string; quantity: Prisma.Decimal }[]>,
  ])
  const names = await namesOf(db, tender.organizationId, bids.map((bid) => bid.inviteId))
  const needed = new Map(items.map((item) => [item.id, Number(item.quantity)]))
  return new Map(lotsOf(tender).map((lot) => [lot.id, rankLot(lot, needed, criteriaOf(tender), bids.map((bid) => bidOf(bid, names.get(bid.inviteId)?.name ?? "—")), scores)]))
}
async function namesOf(db: Tx | typeof prisma, orgId: string, inviteIds: readonly string[]): Promise<Map<string, { supplierId: string; name: string }>> {
  const invites: { id: string; supplierId: string }[] = await db.supplierInquiryInvite.findMany({ where: { organizationId: orgId, id: { in: [...inviteIds] } }, select: { id: true, supplierId: true } })
  const cards: { id: string; name: string }[] = await db.company.findMany({ where: { organizationId: orgId, id: { in: invites.map((one) => one.supplierId) } }, select: { id: true, name: true } })
  return new Map(invites.map((one) => [one.id, { supplierId: one.supplierId, name: cards.find((card) => card.id === one.supplierId)?.name ?? "—" }]))
}

export async function changeTender(orgId: string, userId: string, id: string, act: TenderAct, now = new Date()): Promise<{ orders?: string[] }> {
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { settings: true } })
  const zone = zoneOf(organization.settings)
  const rates = act.act === "open" ? await ratesOf(orgId, id, now) : new Map<string, number | null>()
  let letters: (() => Promise<unknown>) | null = null
  const run = async (tx: Tx): Promise<{ orders?: string[] }> => {
    const { tender, dueAt, stage } = await held(tx, orgId, id, now)
    const note = (kind: string, data?: Record<string, unknown>) => tenderEvent(tx, tender, kind, userId, data, now)
    // The contract the decision has asked for goes with it; one that people already work on does not.
    const noContract = async (reason: string) => { if (stage === "decided" && !(await takeBackContracts(tx, orgId, "tender", id, { userId, reason, now }))) throw new InquiryRefusal("CONTRACT_GOES", 409) }
    switch (act.act) {
      case "extend": {
        at(stage, "collecting")
        const next = dueMoment(act.dueDay, zone, now)
        // Nobody who counted on the day is left with less time than was promised.
        if (next.getTime() <= dueAt.getTime()) throw new InquiryRefusal("DUE_EARLIER", 400)
        await tx.supplierInquiry.update({ where: { id: tender.inquiryId }, data: { dueAt: next } })
        await note("extended", { was: dueAt.toISOString(), dueAt: next.toISOString() })
        letters = () => writeToAll(tender, "extended", { only: (invite) => !invite.declinedAt })
        return {}
      }
      case "say": {
        at(stage, "collecting")
        const text = need(act.text)
        await tx.procurementTenderQuestion.create({ data: { organizationId: orgId, tenderId: id, askedAt: now, answer: text, answeredAt: now, answeredById: userId } })
        await note("said", { text })
        letters = () => writeToAll(tender, "news", { only: (invite) => !invite.declinedAt, message: text })
        return {}
      }
      case "answer": {
        at(stage, "collecting")
        const text = need(act.text)
        const done = await tx.procurementTenderQuestion.updateMany({ where: { id: act.questionId, tenderId: id, organizationId: orgId, answer: null }, data: { answer: text, answeredAt: now, answeredById: userId } })
        if (done.count !== 1) throw new InquiryRefusal("ANSWERED", 409)
        await note("answered", { text })
        letters = () => writeToAll(tender, "news", { only: (invite) => !invite.declinedAt })
        return {}
      }
      case "open": {
        at(stage, "waiting")
        const bids: Bid[] = await tx.procurementTenderBid.findMany({ where: { tenderId: id, organizationId: orgId }, orderBy: { sealedAt: "asc" } })
        await tx.supplierInquiry.updateMany({ where: { id: tender.inquiryId, status: "open" }, data: { status: "closed", closedAt: now } })
        if (!bids.length) { await tx.procurementTender.update({ where: { id }, data: { stage: "empty" } }); await note("empty"); return {} }
        const names = await namesOf(tx, orgId, bids.map((bid) => bid.inviteId))
        for (const bid of bids) {
          const offer = unsealOffer(orgId, bid)
          if (!offer) throw new InquiryRefusal("SEAL_BROKEN", 409)
          await tx.procurementTenderBid.update({ where: { id: bid.id }, data: { openedAt: now, offer: offer as unknown as Prisma.InputJsonValue, rate: rates.get(offer.currency) ?? null } })
          // From now on it stands among the prices of the request, and an order can be made of it.
          await tx.supplierQuote.create({ data: { organizationId: orgId, requestId: tender.requestId, supplierId: names.get(bid.inviteId)!.supplierId, inviteId: bid.inviteId, currency: offer.currency, leadTimeDays: offer.leadTimeDays, validUntil: offer.validUntil ? new Date(`${offer.validUntil}T00:00:00Z`) : null, terms: offer.terms, note: offer.note, status: "received",
            items: { create: offer.items.map((item) => ({ organizationId: orgId, requestItemId: item.requestItemId, quantity: new Prisma.Decimal(item.quantity), unitPrice: new Prisma.Decimal(item.unitPrice), note: item.note })) } } })
        }
        await tx.procurementTender.update({ where: { id }, data: { stage: "opened", openedAt: now, openedById: userId } })
        await note("opened", { bids: bids.map((bid) => ({ supplier: names.get(bid.inviteId)!.name, seal: bid.seal, sealedAt: bid.sealedAt.toISOString() })) })
        return {}
      }
      case "stars": {
        at(stage, "opened")
        if (!criteriaOf(tender).some((one) => one.id === act.criterionId && one.kind === "people")) throw new InquiryRefusal("NOT_FOUND", 404)
        if (!(await tx.procurementTenderBid.findFirst({ where: { id: act.bidId, tenderId: id, organizationId: orgId, outAt: null }, select: { id: true } }))) throw new InquiryRefusal("NOT_FOUND", 404)
        const key = { bidId: act.bidId, criterionId: act.criterionId, personId: userId }
        await tx.procurementTenderScore.upsert({ where: { bidId_criterionId_personId: key }, create: { ...key, organizationId: orgId, tenderId: id, stars: act.stars }, update: { stars: act.stars } })
        return {}
      }
      case "out": {
        at(stage, "opened")
        const reason = need(act.reason)
        const bid = await tx.procurementTenderBid.findFirst({ where: { id: act.bidId, tenderId: id, organizationId: orgId, outAt: null } })
        if (!bid) throw new InquiryRefusal("NOT_FOUND", 404)
        await tx.procurementTenderBid.update({ where: { id: bid.id }, data: { outAt: now, outById: userId, outReason: reason } })
        await note("out", { supplier: (await namesOf(tx, orgId, [bid.inviteId])).get(bid.inviteId)!.name, reason })
        return {}
      }
      case "decide": {
        at(stage, "opened")
        const rows = await rankAll(tx, tender), problem = awardProblem(lotsOf(tender), rows, act.awards)
        if (problem) throw new InquiryRefusal(problem.code, 409)
        const winners = await namesOf(tx, orgId, ((await tx.procurementTenderBid.findMany({ where: { tenderId: id, organizationId: orgId, id: { in: act.awards.flatMap((award) => award.bidId ?? []) } }, select: { inviteId: true } })) as { inviteId: string }[]).map((one) => one.inviteId))
        const refused = [...(await supplierBlocks(tx, orgId, [...winners.values()].map((one) => one.supplierId), organization.settings)).values()][0]
        if (refused) throw new InquiryRefusal(refused, 409)
        // The pause lasts to the end of its last day by the company's clock.
        const pauseUntil = tender.pauseDays ? dueMoment(dayOf(new Date(now.getTime() + tender.pauseDays * DAY), zone), zone, now) : now
        await tx.procurementTenderAward.createMany({ data: act.awards.map((award) => ({ organizationId: orgId, tenderId: id, lotId: award.lotId, bidId: award.bidId, reason: award.reason?.trim() || null })) })
        const decided = await tx.procurementTender.update({ where: { id }, data: { stage: "decided", decidedAt: now, decidedById: userId, pauseUntil } })
        const lots = lotsOf(tender), nameIn = (award: AwardAsked) => rows.get(award.lotId)?.find((row) => row.bidId === award.bidId)?.supplier ?? null
        await note("decided", { lots: act.awards.map((award) => ({ lot: lots.find((lot) => lot.id === award.lotId)!.name, supplier: nameIn(award), reason: award.reason?.trim() || null })), pauseUntil: pauseUntil.toISOString() })
        const bids: { id: string; inviteId: string }[] = await tx.procurementTenderBid.findMany({ where: { tenderId: id, organizationId: orgId }, select: { id: true, inviteId: true } })
        letters = () => writeToAll(decided, "lost", { only: (invite) => bids.some((bid) => bid.inviteId === invite.id), pause: tender.pauseDays ? pauseUntil : null, of: (invite) => {
          const own = bids.find((bid) => bid.inviteId === invite.id)!, won = act.awards.filter((award) => award.bidId === own.id).map((award) => lots.find((lot) => lot.id === award.lotId)!.name)
          return won.length ? { kind: "won", lots: won } : {}
        } })
        return {}
      }
      case "withdraw": {
        at(stage, "decided")
        const reason = need(act.reason)
        await noContract(reason)
        await tx.procurementTenderAward.deleteMany({ where: { tenderId: id, organizationId: orgId } })
        await tx.procurementTender.update({ where: { id }, data: { stage: "opened", decidedAt: null, decidedById: null, pauseUntil: null } })
        await note("withdrawn", { reason })
        const bidders = new Set(((await tx.procurementTenderBid.findMany({ where: { tenderId: id, organizationId: orgId }, select: { inviteId: true } })) as { inviteId: string }[]).map((one) => one.inviteId))
        letters = () => writeToAll(tender, "withdrawn", { only: (invite) => bidders.has(invite.id) })
        return {}
      }
      case "order": {
        at(stage, "decided")
        if (tender.pauseUntil!.getTime() > now.getTime()) throw new InquiryRefusal("PAUSE", 409)
        const [awards, bids, request] = await Promise.all([
          tx.procurementTenderAward.findMany({ where: { tenderId: id, organizationId: orgId } }) as Promise<{ id: string; lotId: string; bidId: string | null }[]>,
          tx.procurementTenderBid.findMany({ where: { tenderId: id, organizationId: orgId } }) as Promise<Bid[]>,
          tx.purchaseRequest.findUniqueOrThrow({ where: { id: tender.requestId }, include: { items: true } }),
        ])
        const names = await namesOf(tx, orgId, bids.map((bid) => bid.inviteId)), made: string[] = []
        // One order per winner, whatever number of lots it won: only the lines of those lots.
        for (const bid of bids) {
          const own = awards.filter((award) => award.bidId === bid.id)
          if (!own.length) continue
          const offer = bid.offer as unknown as Offer, itemIds = own.flatMap((award) => lotsOf(tender).find((lot) => lot.id === award.lotId)!.itemIds)
          const quote = await tx.supplierQuote.findUnique({ where: { inviteId: bid.inviteId }, select: { id: true } })
          const order = await insertOrder(tx, {
            orgId, userId, supplierId: names.get(bid.inviteId)!.supplierId, requestId: tender.requestId, dealId: request.dealId, quoteId: quote?.id ?? null, departmentId: request.departmentId, category: request.category, currency: offer.currency, note: null,
            expectedDeliveryAt: offer.leadTimeDays === null ? null : new Date(now.getTime() + offer.leadTimeDays * DAY), data: { tender: tenderNumber(tender.seq) },
            lines: itemIds.map((itemId) => { const item = request.items.find((one: { id: string }) => one.id === itemId)!, line = offer.items.find((one) => one.requestItemId === itemId)!; return { name: item.name, unit: item.unit, quantity: Number(item.quantity), unitPrice: line.unitPrice, requestItemId: itemId, dealLineItemId: item.dealLineItemId } }),
          })
          await tx.procurementTenderAward.updateMany({ where: { id: { in: own.map((award) => award.id) } }, data: { orderId: order.id } })
          made.push(order.id)
          await note("ordered", { supplier: names.get(bid.inviteId)!.name, number: procurementNumber("order", order.seq) })
        }
        await tx.procurementTender.update({ where: { id }, data: { stage: "done" } })
        return { orders: made }
      }
      case "cancel": {
        at(stage, "collecting", "waiting", "empty", "opened", "decided")
        const reason = need(act.reason)
        await noContract(reason)
        await tx.procurementTenderAward.deleteMany({ where: { tenderId: id, organizationId: orgId } })
        await tx.supplierInquiry.updateMany({ where: { id: tender.inquiryId, status: "open" }, data: { status: "cancelled", closedAt: now } })
        await tx.procurementTender.update({ where: { id }, data: { stage: "cancelled", cancelledAt: now, cancelReason: reason, decidedAt: null, decidedById: null, pauseUntil: null } })
        await note("cancelled", { reason })
        if (stage !== "empty") letters = () => writeToAll(tender, "cancelled", { only: (invite) => !invite.declinedAt, reason })
        return {}
      }
    }
  }
  const out = await prisma.$transaction(run, { timeout: 30_000 })
  if (act.act !== "stars") logAudit(orgId, "update", "procurement_tender", id, act.act, { newValue: act, userId })
  if (letters) await (letters as () => Promise<unknown>)()
  // Without a pause the decision is final at once; with one the job asks when it is over (lib/procurement/contracts.ts).
  if (act.act === "decide" || act.act === "order") await askForTenderContracts(orgId, id, now)
  return out
}

/** One unit of every currency of the envelopes in the tender's own. Asked before the transaction: the bank may have to be waited for. It names no price and no supplier. */
async function ratesOf(orgId: string, id: string, now: Date): Promise<Map<string, number | null>> {
  const tender = await prisma.procurementTender.findFirst({ where: { id, organizationId: orgId } })
  if (!tender) throw new InquiryRefusal("NOT_FOUND", 404)
  const inquiry = await prisma.supplierInquiry.findUniqueOrThrow({ where: { id: tender.inquiryId }, select: { dueAt: true } })
  if (stageNow(tender, inquiry.dueAt, now) !== "waiting") throw new InquiryRefusal("STAGE", 409)
  const bids: Bid[] = await prisma.procurementTenderBid.findMany({ where: { tenderId: id, organizationId: orgId } })
  const currencies = [...new Set(bids.flatMap((bid) => unsealOffer(orgId, bid)?.currency ?? []))]
  return new Map(await Promise.all(currencies.map(async (one): Promise<[string, number | null]> => [one, await approvalAmount(orgId, 1, one, now)])))
}

// ─── Reading ─────────────────────────────────────────────────────────────────

export interface TenderRow { id: string; number: string; title: string; stage: TenderStage; dueAt: string; pauseUntil: string | null; asked: number; answered: number; questions: number; request: { id: string; number: string } }
export async function listTenders(orgId: string, options: { requestId?: string; now?: Date } = {}): Promise<TenderRow[]> {
  const now = options.now ?? new Date()
  const rows: Tender[] = await prisma.procurementTender.findMany({ where: { organizationId: orgId, ...(options.requestId ? { requestId: options.requestId } : {}) }, orderBy: { seq: "desc" }, take: 200 })
  const [inquiries, requests, questions] = await Promise.all([
    prisma.supplierInquiry.findMany({ where: { organizationId: orgId, id: { in: rows.map((one) => one.inquiryId) } }, select: { id: true, dueAt: true, invites: { select: { answeredAt: true } } } }) as Promise<{ id: string; dueAt: Date; invites: { answeredAt: Date | null }[] }[]>,
    prisma.purchaseRequest.findMany({ where: { organizationId: orgId, id: { in: rows.map((one) => one.requestId) } }, select: { id: true, seq: true } }) as Promise<{ id: string; seq: number }[]>,
    prisma.procurementTenderQuestion.findMany({ where: { organizationId: orgId, tenderId: { in: rows.map((one) => one.id) }, answer: null }, select: { tenderId: true } }) as Promise<{ tenderId: string }[]>,
  ])
  return rows.map((one) => {
    const inquiry = inquiries.find((row) => row.id === one.inquiryId)!, stage = stageNow(one, inquiry.dueAt, now)
    return { id: one.id, number: tenderNumber(one.seq), title: one.title, stage, dueAt: inquiry.dueAt.toISOString(), pauseUntil: one.pauseUntil?.toISOString() ?? null, asked: inquiry.invites.length, answered: inquiry.invites.filter((invite) => invite.answeredAt).length, questions: stage === "collecting" ? questions.filter((row) => row.tenderId === one.id).length : 0, request: { id: one.requestId, number: procurementNumber("request", requests.find((row) => row.id === one.requestId)?.seq ?? 0) } }
  })
}

export interface TenderCard {
  id: string; inquiryId: string; number: string; title: string; stage: TenderStage; dueAt: string; createdAt: string; createdBy: string | null; message: string | null; currency: string; pauseDays: number; pauseUntil: string | null; pauseOver: boolean
  openedAt: string | null; openedBy: string | null; decidedAt: string | null; decidedBy: string | null; cancelReason: string | null
  request: { id: string; number: string; title: string }
  lots: { id: string; name: string; items: { id: string; name: string; quantity: number; unit: string | null }[]; rows: LotRow[]; award: { bidId: string | null; supplier: string | null; reason: string | null; order: { id: string; number: string } | null; contract: ContractStanding | null } | null }[]
  asked: AskedQuestion[]
  criteria: TenderCriterion[]
  invites: InquiryCard["invites"]
  questions: { id: string; question: string | null; answer: string | null; at: string }[]
  files: { id: string; name: string; size: number }[]
  /** Only after the opening. */
  bids: { id: string; supplier: string; seal: string; sealedAt: string; times: number; currency: string; leadTimeDays: number | null; validUntil: string | null; terms: string | null; note: string | null; contactName: string | null; items: Offer["items"]; answers: Answers; out: { reason: string; by: string | null } | null; files: { id: string; name: string; size: number }[]; stars: { criterionId: string; mine: number | null; average: number | null; people: number }[] }[]
  events: { id: string; kind: string; by: string | null; at: string; data: Record<string, unknown> | null }[]
}
type FileRow = { id: string; originalName: string; fileSize: number; inviteId: string | null }

export async function readTender(orgId: string, id: string, who: { userId: string | null; sums: boolean; send: boolean }, now = new Date()): Promise<TenderCard | null> {
  const tender = await prisma.procurementTender.findFirst({ where: { id, organizationId: orgId } })
  if (!tender) return null
  const inquiry = await prisma.supplierInquiry.findUniqueOrThrow({ where: { id: tender.inquiryId }, include: { invites: { orderBy: { createdAt: "asc" } } } })
  const stage = stageNow(tender, inquiry.dueAt, now), seen = isUnsealed(stage) && who.sums, invites = inquiry.invites as Invite[]
  const [request, questions, files, events, awards, bids, scores, rows] = await Promise.all([
    prisma.purchaseRequest.findUniqueOrThrow({ where: { id: tender.requestId }, include: { items: { orderBy: { sortOrder: "asc" } } } }),
    prisma.procurementTenderQuestion.findMany({ where: { tenderId: id, organizationId: orgId }, orderBy: { askedAt: "asc" } }) as Promise<{ id: string; question: string | null; answer: string | null; askedAt: Date }[]>,
    prisma.procurementFile.findMany({ where: { organizationId: orgId, OR: [{ requestId: tender.requestId }, ...(seen ? [{ inviteId: { in: invites.map((one) => one.id) } }] : [])] }, orderBy: { createdAt: "asc" }, select: { id: true, originalName: true, fileSize: true, inviteId: true } }) as Promise<FileRow[]>,
    prisma.procurementTenderEvent.findMany({ where: { tenderId: id, organizationId: orgId }, orderBy: { createdAt: "desc" }, take: 300 }) as Promise<{ id: string; kind: string; actorId: string | null; data: unknown; createdAt: Date }[]>,
    prisma.procurementTenderAward.findMany({ where: { tenderId: id, organizationId: orgId } }) as Promise<{ lotId: string; bidId: string | null; reason: string | null; orderId: string | null }[]>,
    (seen ? prisma.procurementTenderBid.findMany({ where: { tenderId: id, organizationId: orgId }, orderBy: { sealedAt: "asc" } }) : Promise.resolve([])) as Promise<Bid[]>,
    (seen ? prisma.procurementTenderScore.findMany({ where: { tenderId: id, organizationId: orgId } }) : Promise.resolve([])) as Promise<{ bidId: string; criterionId: string; personId: string; stars: number }[]>,
    seen ? rankAll(prisma, tender) : Promise.resolve(new Map<string, LotRow[]>()),
  ])
  const [names, people, orders] = await Promise.all([
    namesOf(prisma, orgId, invites.map((one) => one.id)),
    prisma.user.findMany({ where: { organizationId: orgId, id: { in: [...new Set([tender.createdById, tender.openedById, tender.decidedById, ...events.map((one) => one.actorId), ...bids.map((bid) => bid.outById)].filter((one): one is string => Boolean(one)))] } }, select: { id: true, name: true, email: true } }) as Promise<{ id: string; name: string | null; email: string }[]>,
    prisma.purchaseOrder.findMany({ where: { organizationId: orgId, id: { in: awards.flatMap((one) => one.orderId ?? []) } }, select: { id: true, seq: true } }) as Promise<{ id: string; seq: number }[]>,
  ])
  const contracts = seen ? await contractStandings(orgId, bids.map((bid) => tenderKey(id, names.get(bid.inviteId)?.supplierId ?? ""))) : new Map<string, ContractStanding>()
  const person = (one: string | null) => { const found = people.find((row) => row.id === one); return found ? found.name || found.email : null }
  const lang = inquiryLang(inquiry.lang), iso = (value: Date | null) => value?.toISOString() ?? null, criteria = criteriaOf(tender)
  return {
    id, inquiryId: tender.inquiryId, number: tenderNumber(tender.seq), title: tender.title, stage, dueAt: inquiry.dueAt.toISOString(), createdAt: tender.createdAt.toISOString(), createdBy: person(tender.createdById), message: inquiry.message, currency: tender.currency, pauseDays: tender.pauseDays, pauseUntil: iso(tender.pauseUntil), pauseOver: tender.pauseUntil !== null && tender.pauseUntil.getTime() <= now.getTime(),
    openedAt: iso(tender.openedAt), openedBy: person(tender.openedById), decidedAt: iso(tender.decidedAt), decidedBy: person(tender.decidedById), cancelReason: tender.cancelReason,
    request: { id: request.id, number: procurementNumber("request", request.seq), title: request.title }, criteria, asked: askedOf(tender),
    lots: lotsOf(tender).map((lot) => {
      const award = awards.find((one) => one.lotId === lot.id), bid = bids.find((one) => one.id === award?.bidId), order = orders.find((one) => one.id === award?.orderId)
      return { id: lot.id, name: lot.name, rows: rows.get(lot.id) ?? [], items: lot.itemIds.flatMap((itemId) => { const item = request.items.find((one: { id: string }) => one.id === itemId); return item ? [{ id: item.id, name: item.name, quantity: Number(item.quantity), unit: item.unit }] : [] }),
        award: award ? { bidId: award.bidId, supplier: bid ? names.get(bid.inviteId)?.name ?? "—" : null, reason: award.reason, order: order ? { id: order.id, number: procurementNumber("order", order.seq) } : null, contract: (bid && contracts.get(tenderKey(id, names.get(bid.inviteId)!.supplierId))) || null } : null }
    }),
    invites: invites.map((invite) => ({ id: invite.id, supplier: { id: invite.supplierId, name: names.get(invite.id)?.name ?? "—" }, state: inviteState(invite), email: invite.email, phone: invite.phone, declineReason: invite.declineReason, remindedAt: iso(invite.remindedAt), openedAt: iso(invite.openedAt), answeredAt: iso(invite.answeredAt), declinedAt: iso(invite.declinedAt), contactName: null, files: [],
      // Once an envelope lies here, whoever holds the link could put another in its place: it is the supplier's alone.
      link: who.send && stage === "collecting" && !invite.answeredAt ? linkOf(invite.token, lang) : null })),
    questions: questions.map((one) => ({ id: one.id, question: one.question, answer: one.answer, at: one.askedAt.toISOString() })),
    files: files.filter((file) => !file.inviteId).map(fileCard),
    bids: bids.map((bid) => { const offer = bid.offer as unknown as Offer; return {
      id: bid.id, supplier: names.get(bid.inviteId)?.name ?? "—", seal: bid.seal, sealedAt: bid.sealedAt.toISOString(), times: bid.times, currency: offer.currency, leadTimeDays: offer.leadTimeDays, validUntil: offer.validUntil, terms: offer.terms, note: offer.note, contactName: offer.contactName, items: offer.items, answers: offer.answers ?? {},
      out: bid.outAt ? { reason: bid.outReason!, by: person(bid.outById) } : null, files: files.filter((file) => file.inviteId === bid.inviteId).map(fileCard),
      stars: criteria.filter((one) => one.kind === "people").map((one) => { const given = scores.filter((score) => score.bidId === bid.id && score.criterionId === one.id); return { criterionId: one.id, mine: given.find((score) => score.personId === who.userId)?.stars ?? null, average: given.length ? Math.round((given.reduce((all, score) => all + score.stars, 0) / given.length) * 10) / 10 : null, people: given.length } }),
    } }),
    events: events.map((one) => ({ id: one.id, kind: one.kind, by: person(one.actorId), at: one.createdAt.toISOString(), data: (one.data as Record<string, unknown> | null) ?? null })),
  }
}

/** A request whose tender is running is bought from only through it. */
export const tenderOfRequest = (db: Tx | typeof prisma, orgId: string, requestId: string): Promise<Tender | null> => db.procurementTender.findFirst({ where: { organizationId: orgId, requestId, stage: { notIn: ["cancelled", "empty"] } }, orderBy: { seq: "desc" } })

/** A file a supplier sent with an envelope nobody has opened. */
export async function isSealedFile(orgId: string, inviteId: string): Promise<boolean> {
  const invite = await prisma.supplierInquiryInvite.findFirst({ where: { id: inviteId, organizationId: orgId }, select: { inquiryId: true, inquiry: { select: { kind: true } } } })
  if (invite?.inquiry.kind !== "sealed") return false
  const tender = await prisma.procurementTender.findUnique({ where: { inquiryId: invite.inquiryId }, select: { stage: true, openedAt: true } })
  return !tender?.openedAt
}

/** The order is large enough for a tender and none stands behind it. A sum whose rate is not known counts as large. */
export async function lacksTender(tx: Tx, orgId: string, orderId: string, sum: number | null, settings: unknown): Promise<number | null> {
  const from = tenderFrom(settings)
  if (from === null || (sum !== null && sum < from)) return null
  if ((await tx.procurementTenderAward.count({ where: { organizationId: orgId, orderId } })) > 0) return null
  // An auction is a competition as well.
  return (await tx.procurementAuction.count({ where: { organizationId: orgId, orderId } })) > 0 ? null : from
}
