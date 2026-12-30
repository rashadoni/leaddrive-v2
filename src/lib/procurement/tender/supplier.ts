/** The tender on the supplier's page: the envelope, the questions and the result. Runs in the organization's own context; the token has been read by `inquiry/supplier-page.ts`. */
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { inquiryState, type Offer } from "@/lib/procurement/inquiry/rules"
import type { AnswerOutcome, Invite } from "@/lib/procurement/inquiry/supplier-page"
import { notifyProcurement } from "@/lib/procurement/notify"
import { isUnsealed, stageNow, tenderNumber, type TenderForSupplier } from "./rules"
import { sealOffer } from "./seal"
import { askedOf, criteriaOf, lotsOf, tenderEvent, writeToAll } from "./store"

const MAX_QUESTIONS = 10
type Tx = Prisma.TransactionClient
const tenderOf = (db: Tx | typeof prisma, invite: Invite) => db.procurementTender.findUniqueOrThrow({ where: { inquiryId: invite.inquiryId } })
const nameOf = async (invite: Invite) => (await prisma.company.findFirst({ where: { id: invite.supplierId, organizationId: invite.organizationId }, select: { name: true } }))?.name ?? "—"
/** The end of the tender and an envelope meet at the row of the asking: it is in time or refused. */
async function stillOpen(tx: Tx, invite: Invite, now: Date): Promise<boolean> {
  const rows = await tx.$queryRaw<{ status: string; dueAt: Date }[]>`SELECT "status", "dueAt" FROM "supplier_inquiries" WHERE "id" = ${invite.inquiryId} FOR UPDATE`
  return Boolean(rows[0]) && inquiryState(rows[0], now) === "open"
}

export async function sealAnswer(invite: Invite, offer: Offer, now: Date): Promise<AnswerOutcome> {
  const orgId = invite.organizationId, name = await nameOf(invite), own = sealOffer(orgId, offer)
  const tender = await prisma.$transaction(async (tx: Tx) => {
    if (!(await stillOpen(tx, invite, now))) return null
    const row = await tenderOf(tx, invite), before = await tx.procurementTenderBid.findUnique({ where: { inviteId: invite.id }, select: { id: true } })
    if (before) await tx.procurementTenderBid.update({ where: { id: before.id }, data: { ...own, sealedAt: now, times: { increment: 1 } } })
    else await tx.procurementTenderBid.create({ data: { ...own, organizationId: orgId, tenderId: row.id, inviteId: invite.id, sealedAt: now } })
    await tx.supplierInquiryInvite.update({ where: { id: invite.id }, data: { answeredAt: now, openedAt: invite.openedAt ?? now, declinedAt: null, declineReason: null, contactName: offer.contactName } })
    await tenderEvent(tx, row, before ? "bid_changed" : "bid", null, { supplier: name, seal: own.seal }, now)
    return row
  })
  if (!tender) return { ok: false, code: "ENDED" }
  logAudit(orgId, "create", "procurement_tender_bid", tender.id, name, { newValue: { by: "supplier", seal: own.seal } })
  await writeToAll(tender, "receipt", { only: (one) => one.id === invite.id, seal: own.seal, when: now })
  return { ok: true }
}

/** «İştirak etmirəm» after an envelope was sent: it is taken out unopened, and the file of the tender says so. */
export async function takeBack(tx: Tx, invite: Invite, now: Date): Promise<void> {
  const tender = await tenderOf(tx, invite), bid = await tx.procurementTenderBid.findUnique({ where: { inviteId: invite.id }, select: { id: true, seal: true } })
  const supplier = (await tx.company.findFirst({ where: { id: invite.supplierId, organizationId: invite.organizationId }, select: { name: true } }))?.name ?? "—"
  if (bid) await tx.procurementTenderBid.delete({ where: { id: bid.id } })
  await tenderEvent(tx, tender, "declined", null, { supplier, ...(bid ? { seal: bid.seal } : {}) }, now)
}

export async function askInTender(invite: Invite, text: unknown, now: Date): Promise<AnswerOutcome> {
  const question = typeof text === "string" ? text.trim().slice(0, 1000) : ""
  if (question.length < 3) return { ok: false, code: "TEXT" }
  if (invite.inquiry.kind !== "sealed") return { ok: false, code: "INVALID" }
  const outcome = await prisma.$transaction(async (tx: Tx) => {
    if (!(await stillOpen(tx, invite, now))) return "ENDED" as const
    const tender = await tenderOf(tx, invite)
    if (await tx.procurementTenderQuestion.count({ where: { inviteId: invite.id } }) >= MAX_QUESTIONS) return "TOO_MANY" as const
    await tx.procurementTenderQuestion.create({ data: { organizationId: invite.organizationId, tenderId: tender.id, inviteId: invite.id, question, askedAt: now } })
    await tenderEvent(tx, tender, "question", null, { text: question }, now)
    return tender
  })
  if (outcome === "ENDED" || outcome === "TOO_MANY") return { ok: false, code: outcome }
  await notifyProcurement({ orgId: invite.organizationId, recipients: [outcome.createdById], entityType: "procurement_tender", entityId: outcome.id, event: { kind: "tender.question", number: tenderNumber(outcome.seq), title: question.slice(0, 160) } })
  return { ok: true }
}

export async function isOpenedTender(invite: Invite): Promise<boolean> { return isUnsealed((await tenderOf(prisma, invite)).stage) }

export async function tenderForSupplier(invite: Invite, now: Date): Promise<{ view: TenderForSupplier; offer: Offer | null } | null> {
  if (invite.inquiry.kind !== "sealed") return null
  const orgId = invite.organizationId, tender = await tenderOf(prisma, invite), stage = stageNow(tender, invite.inquiry.dueAt, now)
  const [questions, bid, awards] = await Promise.all([
    prisma.procurementTenderQuestion.findMany({ where: { tenderId: tender.id, organizationId: orgId, OR: [{ answer: { not: null } }, { inviteId: invite.id }] }, orderBy: { askedAt: "asc" } }) as Promise<{ id: string; question: string | null; answer: string | null; askedAt: Date; inviteId: string | null }[]>,
    prisma.procurementTenderBid.findUnique({ where: { inviteId: invite.id } }),
    prisma.procurementTenderAward.findMany({ where: { tenderId: tender.id, organizationId: orgId }, select: { lotId: true, bidId: true } }) as Promise<{ lotId: string; bidId: string | null }[]>,
  ])
  const decided = stage === "decided" || stage === "done", won = bid && decided ? awards.filter((one) => one.bidId === bid.id) : []
  return {
    offer: bid && isUnsealed(stage) ? (bid.offer as unknown as Offer) : null,
    view: {
      number: tenderNumber(tender.seq), title: tender.title, stage, lots: lotsOf(tender).map((lot) => ({ name: lot.name, itemIds: lot.itemIds })), criteria: criteriaOf(tender).map(({ name, weight, kind }) => ({ name, weight, kind })), asked: askedOf(tender),
      questions: questions.map((one) => ({ id: one.id, question: one.question, answer: one.answer, at: one.askedAt.toISOString(), own: one.inviteId === invite.id })),
      sealed: bid ? { at: bid.sealedAt.toISOString(), seal: bid.seal, times: bid.times } : null,
      result: bid && decided ? (won.length ? "won" : "lost") : null, wonLots: won.map((one) => lotsOf(tender).find((lot) => lot.id === one.lotId)!.name),
    },
  }
}
