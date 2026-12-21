/**
 * POST /api/v1/loyalty-accounts/till/code  body: { contactId, rewardId | redemptionId | pointsPayment }
 *
 * `pointsPayment: N` — the customer pays N points of a purchase (owner 2026-12-07,
 * «Касса делает всё»): spending points at the till is confirmed like a reward.
 * The till's staff send it — whoever writes loyalty, and the Sales role.
 *
 * Send the customer the code that confirms a reward (owner 2026-12-06, «Защита
 * карты»). It goes to the number on the customer's card in the CRM — never to
 * one the request names — by WhatsApp from LeadDrive's own number, in the same
 * template the sign-in and signature codes use.
 *
 * Each code is a paid message to somebody's phone, so the limits are decided
 * on the member's locked code row before anything is sent: one a minute, five
 * an hour, whoever asks. Only an HMAC of the code is stored, bound to what it
 * confirms; the code is never logged or returned.
 */
import { NextRequest, NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { maskSignerPhone } from "@/lib/esign/signer-contact"
import { sendSigningCode, signingCodeAvailable, signingSender, type WhatsAppDelivery } from "@/lib/esign/whatsapp-delivery"
import { SIGNING_CODE_RESEND_MS } from "@/lib/esign/signing-code"
import {
  REWARD_CODE_TTL_MS,
  newRewardCode,
  readTillTarget,
  rewardCodeHash,
  rewardCodeSecret,
  rewardCodeSendDecision,
  tillTargetKey,
} from "@/lib/loyalty/till-guard"
import { lockCodeRow, memberCodePhone, targetProblem, tillPolicy } from "@/lib/loyalty/till"
import { mayOperateTill } from "@/lib/loyalty/till-purchase"

export const POST = withRlsAuth("loyalty", "read", async (req: NextRequest, auth) => {
  const orgId = auth.orgId
  if (!mayOperateTill(auth.role)) {
    return NextResponse.json({ error: "Only the till's staff do this", code: "NOT_TILL_STAFF" }, { status: 403 })
  }
  const body = (await req.json().catch(() => null)) as { contactId?: unknown; rewardId?: unknown; redemptionId?: unknown; pointsPayment?: unknown } | null
  const contactId = typeof body?.contactId === "string" ? body.contactId.trim() : ""
  const target = readTillTarget(body)
  if (!contactId || !target) {
    return NextResponse.json({ error: "`contactId` and one of `rewardId` / `redemptionId` / `pointsPayment` are required" }, { status: 400 })
  }

  const policy = await tillPolicy(orgId)
  if (!policy.guard.rewardCode) {
    return NextResponse.json({ error: "This company hands rewards over without a code", code: "CODE_NOT_REQUIRED" }, { status: 409 })
  }
  const secret = rewardCodeSecret()
  if (!secret) return NextResponse.json({ error: "Codes are not available", code: "CODE_UNAVAILABLE" }, { status: 503 })

  const [contact, account]: [{ phone: string | null } | null, { id: string } | null] = await Promise.all([
    prisma.contact.findFirst({ where: { id: contactId, organizationId: orgId }, select: { phone: true } }),
    prisma.loyaltyAccount.findFirst({ where: { organizationId: orgId, contactId }, select: { id: true } }),
  ])
  if (!contact) return NextResponse.json({ error: "Member not found" }, { status: 404 })
  if (!account) return NextResponse.json({ error: "This customer has no points yet", code: "NO_ACCOUNT" }, { status: 409 })

  const problem = await targetProblem(orgId, contactId, target)
  if (problem) {
    const reason = typeof problem === "string" ? problem : problem.reason
    return NextResponse.json(
      { error: "This reward cannot be handed over", code: reason.toUpperCase(), ...(typeof problem === "string" ? {} : problem) },
      { status: 409 },
    )
  }

  const phone = memberCodePhone(contact.phone, policy.country)
  if (!phone) {
    return NextResponse.json({ error: "The customer has no number a code can be sent to", code: "NO_PHONE" }, { status: 422 })
  }
  const sender = await signingSender().catch(() => null)
  if (!signingCodeAvailable(sender)) {
    return NextResponse.json({ error: "Codes cannot be sent right now", code: "CODE_UNAVAILABLE" }, { status: 503 })
  }

  const now = new Date()
  const key = tillTargetKey(target)
  let claim:
    | { kind: "refused"; reason: "too_soon" | "too_many"; retryAfterSeconds: number }
    | { kind: "claimed"; code: string; rowId: string }
  try {
    claim = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const row = await lockCodeRow(tx, orgId, account.id)
      const decision = rewardCodeSendDecision(row, now)
      if (!decision.ok) return { kind: "refused", reason: decision.reason, retryAfterSeconds: decision.retryAfterSeconds } as const
      const code = newRewardCode()
      await tx.loyaltyTillCode.updateMany({
        where: { id: row.id, organizationId: orgId },
        data: {
          target: key,
          codeHash: rewardCodeHash(secret, row.id, key, code),
          codeExpiresAt: new Date(now.getTime() + REWARD_CODE_TTL_MS),
          codeSentAt: now,
          codeAttempts: 0,
          codeSendCount: decision.sendCount,
          codeWindowStartedAt: decision.windowStartedAt,
          requestedBy: auth.userId,
        },
      })
      return { kind: "claimed", code, rowId: row.id } as const
    })
  } catch (error) {
    console.error("[loyalty till code] claim failed:", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }

  if (claim.kind === "refused") {
    return NextResponse.json(
      {
        error: "A code was sent a moment ago",
        code: claim.reason === "too_soon" ? "CODE_TOO_SOON" : "CODE_TOO_MANY",
        retryAfterSeconds: claim.retryAfterSeconds,
        sentTo: maskSignerPhone(phone),
      },
      { status: 429, headers: { "Retry-After": String(claim.retryAfterSeconds) } },
    )
  }

  const delivery: WhatsAppDelivery = await sendSigningCode(sender!, { to: phone, code: claim.code, language: policy.locale }).catch(
    () => ({ status: "failed", reason: "network" }) as WhatsAppDelivery,
  )
  if (delivery.status !== "sent") {
    // The code never left, so it must not stay valid. `codeSentAt` stays: a
    // number that cannot be reached is not written to again for a minute.
    await prisma.loyaltyTillCode
      .updateMany({ where: { id: claim.rowId, organizationId: orgId }, data: { codeHash: null, codeExpiresAt: null, target: null } })
      .catch(() => {})
    return NextResponse.json(
      {
        error: "The code could not be sent",
        code: delivery.status === "unavailable" ? "CODE_UNAVAILABLE" : "CODE_NOT_SENT",
        // Meta 131026: the number has no WhatsApp.
        noWhatsApp: delivery.reason === "meta_131026",
      },
      { status: 502 },
    )
  }

  return NextResponse.json({
    success: true,
    sentTo: maskSignerPhone(phone),
    expiresInSeconds: Math.round(REWARD_CODE_TTL_MS / 1000),
    resendInSeconds: Math.round(SIGNING_CODE_RESEND_MS / 1000),
  })
})
