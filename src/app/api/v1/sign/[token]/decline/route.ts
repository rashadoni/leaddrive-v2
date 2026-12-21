/**
 * CLM Slice 2b — Public e-sign decline route.
 *
 * POST /api/v1/sign/[token]/decline
 *
 * SECURITY: Public route — token IS the only auth. Re-verifies HMAC +
 * constant-time tokenHash compare + expiry on every call.
 *
 * Refusals carry the same machine `code` as the signing route (2026-12-05): LINK_EXPIRED,
 * LINK_INVALID, NOT_A_SIGNER, ALREADY_SIGNED, ALREADY_DECLINED, ENVELOPE_COMPLETED / _VOIDED /
 * _DECLINED / _EXPIRED.
 */
import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { endedEnvelopeCode, signerStateCode, spentTokenHash, verifySigningLink } from "@/lib/esign/signing-session"
import { signingNoticeRecipients } from "@/lib/esign/notice-recipients"
import { canSignerTransition, canEnvelopeTransition, deriveEnvelopeStatus } from "@/lib/esign/state-machine"
import { buildAuditEvent } from "@/lib/esign/audit-event-builder"
import { createNotification } from "@/lib/notifications"
import { runWithRlsBypass } from "@/lib/rls-context"
import { contractEventNotice } from "@/lib/contract-lifecycle/notification-text"
import { recipientLocales } from "@/lib/contract-lifecycle/recipient-locales"
import { notifySignSender } from "@/lib/sign-docs/notify"
import type { EnvelopeStatus, SignerStatus } from "@/lib/esign/types"

// ─── POST — decline ───────────────────────────────────────────────────────────

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token: rawToken } = await params

  return runWithRlsBypass(async () => {
  // Steps 1–3: the token, the signer and the stored hash — the check the signing route makes
  // (src/lib/esign/signing-session.ts), so both refuse a link with the same codes.
  const verified = await verifySigningLink(rawToken)
  if (verified instanceof NextResponse) return verified
  const { signer } = verified
  const claims = { eid: verified.envelopeId }

  // FIX 3 (MED): Only signers can decline. CC/copy observers have nothing to decline.
  if (signer.role !== "signer") {
    return NextResponse.json(
      { error: "Only signers may decline", code: "NOT_A_SIGNER" },
      { status: 403 }
    )
  }

  // Step 4: State guards
  const signerDeclinable: SignerStatus[] = ["sent", "viewed"]
  if (!signerDeclinable.includes(signer.status as SignerStatus)) {
    const code = signerStateCode(signer.status)
    return NextResponse.json(
      { error: `Cannot decline from status "${signer.status}"`, ...(code ? { code } : {}) },
      { status: 409 }
    )
  }

  // Step 5: Load envelope
  let envelope: Awaited<ReturnType<typeof prisma.esignEnvelope.findFirst>> & {
    signers?: Array<{ id: string; role: string; status: string }>
  } | null
  try {
    envelope = await prisma.esignEnvelope.findFirst({
      where: { id: claims.eid },
      include: {
        signers: {
          select: { id: true, role: true, status: true },
        },
      },
    }) as (typeof envelope)
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }

  if (!envelope) {
    return NextResponse.json({ error: "Unauthorized", code: "LINK_INVALID" }, { status: 401 })
  }

  const envelopeDeclinable: EnvelopeStatus[] = ["sent", "in_progress"]
  if (!envelopeDeclinable.includes(envelope.status as EnvelopeStatus)) {
    const ended = endedEnvelopeCode(envelope.status)
    return NextResponse.json(
      { error: `Envelope is not in a declinable state (${envelope.status})`, ...(ended ? { code: ended } : {}) },
      { status: ended ? 410 : 409 }
    )
  }

  // Parse optional reason from body
  let reason: string | null = null
  try {
    const body = await req.json()
    if (body && typeof body === "object" && typeof (body as Record<string, unknown>).reason === "string") {
      const r = ((body as Record<string, unknown>).reason as string).trim()
      reason = r.length > 0 ? r.slice(0, 500) : null
    }
  } catch {
    // Body is optional — swallow parse errors
  }

  const now = new Date()
  const ip = req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip") ?? null
  const ua = req.headers.get("user-agent") ?? null

  // Build audit events
  const signerTransition = canSignerTransition(signer.status as SignerStatus, "declined")
  if (!signerTransition.ok) {
    return NextResponse.json({ error: signerTransition.error }, { status: 409 })
  }

  const signerAuditBuild = buildAuditEvent({
    organizationId: signer.organizationId,
    envelopeId: signer.envelopeId,
    signerId: signer.id,
    eventType: "signer_declined",
    actorType: "signer",
    actorId: signer.id,
    ipAddress: ip,
    userAgent: ua,
    metadata: { reason: reason ?? undefined, email: signer.email },
    at: now,
  })
  if (!signerAuditBuild.ok) {
    console.error("[sign/decline POST] buildAuditEvent signer_declined failed:", signerAuditBuild.error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }

  // Derive envelope status after this signer declines
  const updatedSigners = ((envelope as any).signers as Array<{ id: string; role: string; status: string }>).map(
    (s) => (s.id === signer!.id ? { ...s, status: "declined" } : s)
  )
  const suggestedEnvelopeStatus = deriveEnvelopeStatus(
    envelope.status as EnvelopeStatus,
    updatedSigners as Array<{ role: "signer" | "cc" | "copy"; status: SignerStatus }>
  )

  let conflict = false

  try {
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // FIX 2 (HIGH): CAS — only proceed if signer is still in an eligible state
      // and the stored tokenHash still matches. count !== 1 → race → 409.
      const casResult = await tx.esignSigner.updateMany({
        where: {
          id: signer!.id,
          tokenHash: signer!.tokenHash, // must match the hash we verified against
          status: { in: ["sent", "viewed"] },
        },
        data: {
          status: "declined",
          declinedAt: now,
          declineReason: reason,
          // FIX 2: the link is single-use — its hash is replaced on the terminal transition. The
          // mark left in its place lets this very link read that it declined (signing-session.ts).
          tokenHash: signer.tokenHash ? spentTokenHash("declined", signer.tokenHash) : null,
        },
      })

      if (casResult.count !== 1) {
        conflict = true
        return
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await tx.esignAuditEvent.create({ data: signerAuditBuild.record as any })

      // 2. Transition envelope if derivation says so (typically → declined)
      if (suggestedEnvelopeStatus) {
        const envTransition = canEnvelopeTransition(
          envelope!.status as EnvelopeStatus,
          suggestedEnvelopeStatus
        )
        if (envTransition.ok) {
          // FIX 6 (LOW): Use "envelope_declined" when the envelope actually
          // transitions to "declined" (a signer declined). Reserve "envelope_voided"
          // for genuine voids (sender-initiated cancellations).
          const envEventType = suggestedEnvelopeStatus === "declined" ? "envelope_declined" : "envelope_voided"
          const envAuditBuild = buildAuditEvent({
            organizationId: signer!.organizationId,
            envelopeId: envelope!.id,
            signerId: null,
            eventType: envEventType,
            actorType: "system",
            actorId: null,
            metadata: { triggeredBySignerId: signer!.id, newStatus: suggestedEnvelopeStatus },
            at: now,
          })

          await tx.esignEnvelope.update({
            where: { id: envelope!.id },
            data: { status: suggestedEnvelopeStatus },
          })

          // A declined price protocol / acceptance act goes back to a draft:
          // it is corrected and sent again (contract-documents.ts). Its frozen
          // text is dropped — the next send freezes the corrected one.
          const documentId = (envelope as { documentId?: string | null }).documentId
          if (suggestedEnvelopeStatus === "declined" && documentId) {
            await tx.contractDocument.updateMany({
              where: { id: documentId, status: "in_signing" },
              data: { status: "draft", signedBody: null, contentHash: null },
            })
          }

          if (envAuditBuild.ok) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            await tx.esignAuditEvent.create({ data: envAuditBuild.record as any })
          }
        }
      }
    })
  } catch (e) {
    console.error("[sign/decline POST] $transaction failed:", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }

  if (conflict) {
    // This signer in another tab, or the sender who withdrew the envelope, got there first.
    const signerNow = await prisma.esignSigner.findFirst({ where: { id: signer.id }, select: { status: true } }).catch(() => null)
    const code = signerNow && signerNow.status !== signer.status ? signerStateCode(signerNow.status) : null
    return NextResponse.json({ error: "Already processed", ...(code ? { code } : {}) }, { status: 409 })
  }

  const envelopeDeclined = suggestedEnvelopeStatus === "declined"

  // Best-effort: notify the contract owner when the envelope is declined.
  // NEVER block the public decline response on a notification error.
  // A PDF from «İmzalar»: its sender hears it, with the person who refused.
  const declinedFileId = (envelope as { signDocumentId?: string | null }).signDocumentId
  if (envelopeDeclined && declinedFileId) {
    const who = signer.fullName
    void prisma.signDocument
      .findFirst({ where: { id: declinedFileId, organizationId: signer.organizationId }, select: { id: true, title: true, createdBy: true } })
      .then((row: { id: string; title: string; createdBy: string | null } | null) => (row ? notifySignSender(signer.organizationId, "declined", row, who) : undefined))
      .catch(() => {})
  }
  if (envelopeDeclined && envelope.contractId) {
    ;(async () => {
      try {
        const contractRow = await prisma.contract.findFirst({
          where: { id: envelope!.contractId },
          select: { id: true, organizationId: true, title: true, createdBy: true },
        })
        if (contractRow) {
          // The author while that person works here, otherwise the administrators and managers:
          // a refusal nobody hears of is a contract nobody corrects (signingNoticeRecipients).
          const recipients = await signingNoticeRecipients(contractRow.organizationId, contractRow.createdBy)
          const localeOf = await recipientLocales(contractRow.organizationId, recipients)
          await Promise.allSettled(
            recipients.map((recipient) => {
              const notice = contractEventNotice(localeOf(recipient), "declined", { contract: contractRow.title, signer: signer!.fullName })
              return createNotification({
                organizationId: contractRow.organizationId,
                userId: recipient,
                type: "error",
                title: notice.title,
                message: notice.message,
                entityType: "contract",
                entityId: contractRow.id,
                kind: "contract.declined",
              })
            }),
          )
        }
      } catch {
        // Best-effort: suppress all errors
      }
    })()
  }

  return NextResponse.json({
    success: true,
    data: {
      signer: {
        fullName: signer.fullName,
        email: signer.email,
        status: "declined",
        declinedAt: now,
        reason,
      },
      envelopeDeclined,
    },
  })
  })
}
