/** The auction on the supplier's page: what they see and their bids. Runs in the organization's own context; the token has been read by `inquiry/supplier-page.ts`. */
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import type { AnswerOutcome, Invite } from "@/lib/procurement/inquiry/supplier-page"
import { notifyProcurement } from "@/lib/procurement/notify"
import { auctionNumber, auctionStage, nextBid, readLines, scaleTo, standings, totalOf, typedMoney, type AuctionForSupplier, type BidItem } from "./rules"
import { bidOf, bidsOf } from "./store"

type Tx = Prisma.TransactionClient
export async function auctionForSupplier(invite: Invite, now: Date): Promise<AuctionForSupplier | null> {
  if (invite.inquiry.kind !== "auction") return null
  const auction = await prisma.procurementAuction.findUniqueOrThrow({ where: { inquiryId: invite.inquiryId } }), rows = await bidsOf(prisma, auction)
  const table = standings(rows.map(bidOf)), own = table.find((one) => one.inviteId === invite.id), best = table[0]?.total ?? null, endsAt = invite.inquiry.dueAt
  return {
    number: auctionNumber(auction.seq), title: auction.title, stage: auctionStage({ status: auction.status, startAt: auction.startAt, endsAt, bids: rows.length }, now.getTime()), startAt: auction.startAt.toISOString(), endsAt: endsAt.toISOString(), now: now.toISOString(), currency: auction.currency, extendMinutes: auction.extendMinutes,
    best, next: best === null ? null : nextBid(best, Number(auction.stepPct)), own: own ? { total: own.total, leads: table[0] === own, bids: own.count } : null,
    result: auction.status !== "decided" || !own ? null : auction.winnerInviteId === invite.id ? "won" : "lost",
  }
}

/** First a price for every line; then lower totals only. The end of the auction and a bid meet at the row of the asking. */
export async function bidInAuction(invite: Invite, body: { items?: unknown; total?: unknown; contactName?: unknown }, now: Date): Promise<AnswerOutcome> {
  if (invite.inquiry.kind !== "auction") return { ok: false, code: "INVALID" }
  const orgId = invite.organizationId, contact = typeof body.contactName === "string" ? body.contactName.trim().slice(0, 120) || null : null
  const outcome = await prisma.$transaction(async (tx: Tx): Promise<AnswerOutcome & { auctionId?: string; total?: number }> => {
    const [{ dueAt, status }] = await tx.$queryRaw<{ dueAt: Date; status: string }[]>`SELECT "dueAt", "status" FROM "supplier_inquiries" WHERE "id" = ${invite.inquiryId} FOR UPDATE`
    const auction = await tx.procurementAuction.findUniqueOrThrow({ where: { inquiryId: invite.inquiryId } }), rows = await bidsOf(tx, auction)
    const stage = auctionStage({ status: auction.status, startAt: auction.startAt, endsAt: dueAt, bids: rows.length }, now.getTime())
    if (stage === "before") return { ok: false, code: "NOT_STARTED" }
    if (stage !== "running" || status !== "open") return { ok: false, code: "ENDED" }
    const table = standings(rows.map(bidOf)), best = table[0]?.total ?? null, mine = rows.find((one) => one.inviteId === invite.id)
    let items: BidItem[]
    if (!mine) {
      const lines: { id: string; quantity: Prisma.Decimal }[] = await tx.purchaseRequestItem.findMany({ where: { requestId: auction.requestId, organizationId: orgId }, select: { id: true, quantity: true } })
      const read = readLines(body.items, lines.map((one) => ({ id: one.id, quantity: Number(one.quantity) })))
      if (typeof read === "string") return { ok: false, code: read }
      items = read
    } else {
      const asked = typedMoney(body.total)
      if (!asked) return { ok: false, code: "PRICE" }
      if (asked > nextBid(best!, Number(auction.stepPct))) return { ok: false, code: "TOO_HIGH" }
      // Always from the first prices: rounding does not pile up over many steps.
      items = scaleTo(mine.items as unknown as BidItem[], asked)
    }
    const total = totalOf(items)
    if (!(total > 0)) return { ok: false, code: "PRICE" }
    await tx.procurementAuctionBid.create({ data: { organizationId: orgId, auctionId: auction.id, inviteId: invite.id, total: new Prisma.Decimal(total), items: items as unknown as Prisma.InputJsonValue, createdAt: now } })
    await tx.supplierInquiryInvite.update({ where: { id: invite.id }, data: { answeredAt: invite.answeredAt ?? now, openedAt: invite.openedAt ?? now, declinedAt: null, declineReason: null, ...(contact ? { contactName: contact } : {}) } })
    // A new leader in the last minutes gives everybody the time to answer.
    const until = new Date(now.getTime() + auction.extendMinutes * 60_000)
    if ((best === null || total < best) && until > dueAt) {
      await tx.supplierInquiry.update({ where: { id: invite.inquiryId }, data: { dueAt: until } })
      await tx.procurementAuction.update({ where: { id: auction.id }, data: { extended: { increment: 1 } } })
    }
    return { ok: true, auctionId: auction.id, total }
  })
  if (!outcome.ok) return outcome
  logAudit(orgId, "create", "procurement_auction_bid", outcome.auctionId!, invite.id, { newValue: { by: "supplier", total: outcome.total } })
  return { ok: true }
}

/** On the tick, right after its asking was closed. */
export async function auctionEnded(inquiryId: string): Promise<void> {
  const auction = await prisma.procurementAuction.findUnique({ where: { inquiryId } })
  if (!auction || auction.status !== "set") return
  const [bidders, asked] = await Promise.all([bidsOf(prisma, auction).then((rows) => new Set(rows.map((one) => one.inviteId)).size), prisma.supplierInquiryInvite.count({ where: { inquiryId } })])
  await notifyProcurement({ orgId: auction.organizationId, recipients: [auction.createdById], entityType: "procurement_auction", entityId: auction.id, event: { kind: "auction.ended", number: auctionNumber(auction.seq), answered: bidders, asked } })
}
