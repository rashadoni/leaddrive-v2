/**
 * POST /api/v1/sign/[token]/code — send the signer the code that confirms the
 * signature (owner 2026-12-01, «Подпись с кодом в WhatsApp»).
 *
 * PUBLIC, like the signing route beside it: the HMAC token is the only
 * authentication, and it is checked the same way (src/lib/esign/signing-session.ts).
 * The code goes to the number the SENDER put on the envelope — never to one
 * the request names — by WhatsApp from LeadDrive's own number.
 *
 * Each code is a paid message to somebody's phone, so the limits are decided
 * on the locked signer row before anything is sent: one a minute, five an
 * hour (src/lib/esign/signing-code.ts). Only a hash of the code is stored,
 * and the code is never logged or returned.
 */
import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { signerStateCode, verifyAndLoad } from "@/lib/esign/signing-session"
import { signingNoticeRecipients } from "@/lib/esign/notice-recipients"
import { buildAuditEvent } from "@/lib/esign/audit-event-builder"
import { createNotification } from "@/lib/notifications"
import { codeNotSentNotice } from "@/lib/contract-lifecycle/notification-text"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { maskSignerPhone } from "@/lib/esign/signer-contact"
import {
  SIGNING_CODE_RESEND_MS,
  SIGNING_CODE_TTL_MS,
  codeSendDecision,
  signingCodesSpent,
  newSigningCode,
  signingCodeHash,
  type CodeState,
} from "@/lib/esign/signing-code"
import { notifySignSender } from "@/lib/sign-docs/notify"
import { sendSigningCode, signingSender, type WhatsAppDelivery } from "@/lib/esign/whatsapp-delivery"

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token: rawToken } = await params
  return runWithRlsBypass(async () => {
    const loaded = await verifyAndLoad(rawToken)
    if (loaded instanceof NextResponse) return loaded
    const { signer, envelope, contract, file } = loaded

    if (signer.role !== "signer") {
      return NextResponse.json({ error: "Only signers may ask for a code", code: "NOT_A_SIGNER" }, { status: 403 })
    }
    if (!["sent", "viewed"].includes(signer.status)) {
      const code = signerStateCode(signer.status)
      return NextResponse.json({ error: `Cannot sign from status "${signer.status}"`, ...(code ? { code } : {}) }, { status: 409 })
    }
    if (!["sent", "in_progress"].includes(envelope.status)) {
      return NextResponse.json({ error: `Envelope is not in a signable state (${envelope.status})` }, { status: 410 })
    }
    if (!signer.codeRequired || !signer.phone) {
      return NextResponse.json({ error: "This signature needs no code", code: "CODE_NOT_REQUIRED" }, { status: 409 })
    }
    const secret = process.env.ESIGN_SECRET
    if (!secret) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    try {
      const earlierUnsigned = await prisma.esignSigner.count({
        where: { envelopeId: signer.envelopeId, role: "signer", order: { lt: signer.order }, status: { not: "signed" } },
      })
      if (earlierUnsigned > 0) {
        return NextResponse.json({ error: "Waiting for earlier signers", code: "OUT_OF_ORDER" }, { status: 409 })
      }
    } catch {
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }

    const now = new Date()
    const ip = req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip") ?? null
    const ua = req.headers.get("user-agent") ?? null

    // Decide and claim on the locked row: two taps send one code, not two.
    let claim:
      | { kind: "conflict" }
      | { kind: "refused"; reason: "too_soon" | "too_many"; retryAfterSeconds: number }
      | { kind: "spent" }
      | { kind: "claimed"; code: string; phone: string }
    try {
      claim = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const locked = await tx.$queryRaw<Array<CodeState & { codeSendTotal: number; phone: string | null; tokenHash: string | null; status: string }>>`
          SELECT "codeHash", "codeExpiresAt", "codeSentAt", "codeAttempts", "codeSendCount", "codeWindowStartedAt", "codeSendTotal", "phone", "tokenHash", "status"
          FROM "esign_signers" WHERE id = ${signer.id} FOR UPDATE
        `
        const row = locked[0]
        if (!row || !row.phone || row.tokenHash !== signer.tokenHash || !["sent", "viewed"].includes(row.status)) {
          return { kind: "conflict" } as const
        }
        // Ten codes for one signer in all: past them only a fresh link from the sender sends more.
        if (signingCodesSpent(row.codeSendTotal)) return { kind: "spent" } as const
        const decision = codeSendDecision(row, now)
        if (!decision.ok) return { kind: "refused", reason: decision.reason, retryAfterSeconds: decision.retryAfterSeconds } as const
        const code = newSigningCode()
        await tx.esignSigner.updateMany({
          where: { id: signer.id },
          data: {
            codeHash: signingCodeHash(secret, signer.id, code),
            codeExpiresAt: new Date(now.getTime() + SIGNING_CODE_TTL_MS),
            codeSentAt: now,
            codeAttempts: 0,
            codeSendCount: decision.sendCount,
            codeWindowStartedAt: decision.windowStartedAt,
            codeSendTotal: row.codeSendTotal + 1,
          },
        })
        return { kind: "claimed", code, phone: row.phone } as const
      })
    } catch (error) {
      console.error("[sign code] claim failed:", error instanceof Error ? error.name : typeof error)
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }

    if (claim.kind === "conflict") return NextResponse.json({ error: "Already processed" }, { status: 409 })
    if (claim.kind === "spent") {
      return NextResponse.json({ error: "No more codes for this link — ask the sender for a new one", code: "CODE_LIMIT_REACHED" }, { status: 429 })
    }
    if (claim.kind === "refused") {
      return NextResponse.json(
        {
          error: "A code was sent a moment ago",
          code: claim.reason === "too_soon" ? "CODE_TOO_SOON" : "CODE_TOO_MANY",
          retryAfterSeconds: claim.retryAfterSeconds,
        },
        { status: 429, headers: { "Retry-After": String(claim.retryAfterSeconds) } },
      )
    }

    const organization = await prisma.organization
      .findUnique({ where: { id: signer.organizationId }, select: { settings: true } })
      .catch(() => null)
    const locale = organizationLocale(organization?.settings)
    const sender = await signingSender().catch(() => null)
    const delivery: WhatsAppDelivery = sender
      ? await sendSigningCode(sender, { to: claim.phone, code: claim.code, language: locale }).catch(
          () => ({ status: "failed", reason: "network" }) as WhatsAppDelivery,
        )
      : { status: "unavailable", reason: "no_sender" }
    const phoneMasked = maskSignerPhone(claim.phone)

    if (delivery.status !== "sent") {
      // The code never left, so it must not stay valid. `codeSentAt` stays: a
      // number that cannot be reached is not written to again for a minute.
      await prisma.esignSigner.updateMany({ where: { id: signer.id }, data: { codeHash: null, codeExpiresAt: null } }).catch(() => {})
      const failed = buildAuditEvent({
        organizationId: signer.organizationId,
        envelopeId: signer.envelopeId,
        signerId: signer.id,
        eventType: "signer_code_failed",
        actorType: "system",
        actorId: null,
        ipAddress: ip,
        userAgent: ua,
        metadata: { stage: "delivery", reason: delivery.reason, phone: phoneMasked },
        at: now,
      })
      if (failed.ok) await prisma.esignAuditEvent.create({ data: failed.record as never }).catch(() => {})
      // The signer can do nothing about it; the person who sent the contract can — or, when the
      // contract has no author who still works here, the administrators and managers
      // (signingNoticeRecipients): otherwise nobody learns the signature is stuck.
      const notice = codeNotSentNotice(locale, { signer: signer.fullName, subject: envelope.subject })
      const day = now.toISOString().slice(0, 10)
      if (file) {
        void notifySignSender(file.organizationId, "undelivered", { id: file.id, title: file.title, createdBy: file.createdBy }, signer.fullName, `esign-code-not-sent:${signer.id}:${day}`)
      }
      if (contract) void signingNoticeRecipients(contract.organizationId, contract.createdBy)
        .then((recipients) =>
          Promise.allSettled(
            recipients.map((recipient) =>
              createNotification({
                organizationId: contract.organizationId,
                userId: recipient,
                type: "warning",
                title: notice.title,
                message: notice.message,
                entityType: "contract",
                entityId: contract.id,
                // One a day for each person told: the key is scoped to the recipient by createNotification.
                idempotencyKey: `esign-code-not-sent:${signer.id}:${day}`,
              }),
            ),
          ),
        )
        .catch(() => {})
      return NextResponse.json({ error: "The code could not be sent", code: "CODE_NOT_SENT" }, { status: 502 })
    }

    const sent = buildAuditEvent({
      organizationId: signer.organizationId,
      envelopeId: signer.envelopeId,
      signerId: signer.id,
      eventType: "signer_code_sent",
      actorType: "signer",
      actorId: signer.id,
      ipAddress: ip,
      userAgent: ua,
      metadata: { channel: "whatsapp", phone: phoneMasked, language: delivery.language },
      at: now,
    })
    if (sent.ok) await prisma.esignAuditEvent.create({ data: sent.record as never }).catch(() => {})

    return NextResponse.json({
      success: true,
      data: {
        phoneMasked,
        expiresInSeconds: Math.round(SIGNING_CODE_TTL_MS / 1000),
        resendAfterSeconds: Math.round(SIGNING_CODE_RESEND_MS / 1000),
      },
    })
  })
}
