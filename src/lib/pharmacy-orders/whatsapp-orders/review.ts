import { Prisma, type PrismaClient } from "@prisma/client"

import { runWithTenant } from "@/lib/rls-context"

/**
 * A call's order the pharmacy is reading in WhatsApp (owner 2026-12-13: «клиент читает в тексте… если у
 * него поправки, то он либо голосовым, либо текстом пишет… ИИ-агент сверяет и делает поправку и
 * обновлённый список опять посылает»). When the call is over the pharmacy gets its list in its WhatsApp
 * conversation (manager-notice.ts sendPharmacyReceipt), and the order remembers that conversation. What
 * the pharmacy writes there next is about that list — on any of the organization's numbers, whether or
 * not the number takes orders written in WhatsApp: the order agent reads it against the call's order.
 */

/** How long after the call an answer in the chat is still about that call's order. */
export const PHONE_ORDER_REVIEW_MS = 24 * 60 * 60_000

/**
 * The orders a message in this conversation may correct: taken on a call, their list sent into this
 * conversation, still waiting for a manager and not in 1C. A manager's own change does not take the order
 * out of here — the save then answers «a manager has it», and the pharmacy is told so.
 */
export function reviewOrderWhere(orgId: string, conversationId: string, now: number): Prisma.PharmacyPhoneOrderWhereInput {
  return { organizationId: orgId, conversationId, source: "phone", status: "pending_review", erpState: null,
    callStartedAt: { gte: new Date(now - PHONE_ORDER_REVIEW_MS) }, pharmacyReceipt: { path: ["status"], equals: "sent" } }
}

/** The webhook's question: is this conversation's next message the order agent's to read? */
export async function phoneOrderUnderReview(db: PrismaClient, orgId: string, conversationId: string, now: number = Date.now()): Promise<boolean> {
  const order = await runWithTenant(orgId, () => db.pharmacyPhoneOrder.findFirst({
    where: reviewOrderWhere(orgId, conversationId, now), select: { id: true } }))
  return Boolean(order)
}

/** What the order's receipt remembers of the pharmacy's answer (manager-notice.ts PharmacyReceipt.review). */
export async function recordPharmacyReview(db: PrismaClient, orgId: string, orderId: string, changed: boolean, at: Date) {
  await runWithTenant(orgId, async () => {
    const order = await db.pharmacyPhoneOrder.findFirst({ where: { id: orderId, organizationId: orgId }, select: { pharmacyReceipt: true } })
    const receipt = order?.pharmacyReceipt
    if (!receipt || typeof receipt !== "object" || Array.isArray(receipt) || receipt.status !== "sent") return
    const before = receipt.review && typeof receipt.review === "object" && !Array.isArray(receipt.review) ? receipt.review : {}
    const corrections = (typeof before.corrections === "number" ? before.corrections : 0) + (changed ? 1 : 0)
    // Only while the receipt is the one read above: a failure Meta reports meanwhile is not written over.
    await db.pharmacyPhoneOrder.updateMany({ where: { id: orderId, organizationId: orgId, pharmacyReceipt: { equals: receipt as Prisma.InputJsonObject } },
      data: { pharmacyReceipt: { ...receipt, review: { at: at.toISOString(), changed: corrections > 0, corrections } } as Prisma.InputJsonObject } })
  })
}
