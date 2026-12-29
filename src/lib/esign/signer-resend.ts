/**
 * The signing link again — «Напомнить» — or to a corrected number or address.
 *
 * One function for a contract's envelope and for a document of «İmzalar»: the
 * caller has checked who asks and names the envelope's owner; everything after
 * — the fresh token, the code's rule, the audit and the delivery — is the same.
 * Moved unchanged from the contract's route when «İmzalar» came (2026-12-13).
 */
import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { issueToken } from "@/lib/esign/token-issuer"
import { buildAuditEvent } from "@/lib/esign/audit-event-builder"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { deliverSigningInvitations } from "@/lib/esign/invitation-delivery"
import { maskSignerPhone } from "@/lib/esign/signer-contact"
import { MANUAL_REMINDER_GAP_MS, SIGNER_VIEW_SELECT, signerView, type SignerRow } from "@/lib/esign/signer-view"
import { signingCodeAvailable, signingSender } from "@/lib/esign/whatsapp-delivery"
import { DocuSignError } from "@/lib/esign/docusign/client"
import { DOCUSIGN, openDocuSign } from "@/lib/esign/docusign/config"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"

// The signing link's host: configuration first, the request only as the last resort
// (src/lib/esign/signing-base-url.ts).
const baseUrl = signingBaseUrl

/** «Напомнить» for an envelope at DocuSign: DocuSign writes again to whoever's turn it is. */
async function remindAtDocuSign(ctx: { orgId: string; userId: string | null }, ids: { envelopeId: string; externalEnvelopeId: string; signerId: string }, now: Date) {
  try {
    const docuSign = await openDocuSign(ctx.orgId)
    if (!docuSign) return NextResponse.json({ error: "DocuSign is not connected", code: "DOCUSIGN_NOT_CONNECTED" }, { status: 409 })
    await docuSign.api.resendEnvelope(ids.externalEnvelopeId)
  } catch (error) {
    if (!(error instanceof DocuSignError)) throw error
    console.error("[docusign] reminder not sent:", ids.envelopeId, error.code, error.apiCode ?? "", error.detail)
    return NextResponse.json({ error: "DocuSign did not send the reminder", code: "DOCUSIGN_UNAVAILABLE" }, { status: 503 })
  }
  await prisma.esignSigner.updateMany({ where: { id: ids.signerId, organizationId: ctx.orgId }, data: { manualRemindedAt: now } })
  const audit = buildAuditEvent({
    organizationId: ctx.orgId,
    envelopeId: ids.envelopeId,
    signerId: ids.signerId,
    eventType: "signer_reminded",
    actorType: ctx.userId ? "user" : "system",
    actorId: ctx.userId ?? undefined,
    metadata: { by: "card", provider: DOCUSIGN },
    at: now,
  })
  if (audit.ok) await prisma.esignAuditEvent.create({ data: audit.record as never })
  const row = (await prisma.esignSigner.findFirst({ where: { id: ids.signerId, organizationId: ctx.orgId }, select: SIGNER_VIEW_SELECT })) as SignerRow | null
  return NextResponse.json({ success: true, data: { signer: row ? signerView(row, now) : null, delivery: null, signingLink: null } })
}

const OPEN_ENVELOPE = ["sent", "in_progress"]
const WAITING_SIGNER = ["sent", "viewed"]

export async function resendSigningLink(
  req: NextRequest,
  ctx: { orgId: string; userId: string | null },
  /** Whose envelope: the contract's, or the document's of «İmzalar». */
  ids: ({ contractId: string } | { signDocumentId: string }) & { envelopeId: string; signerId: string },
  change: { phone: string | null; email: string | null } | null,
) {
  const { orgId, userId } = ctx
  const secret = process.env.ESIGN_SECRET
  if (!secret) return NextResponse.json({ error: "E-sign is not configured (missing secret)", errorKey: "esignNotConfigured" }, { status: 500 })

  const [envelope, organization] = await Promise.all([
    prisma.esignEnvelope.findFirst({
      where: { id: ids.envelopeId, organizationId: orgId, ...("contractId" in ids ? { contractId: ids.contractId } : { signDocumentId: ids.signDocumentId }) },
      select: {
        id: true,
        status: true,
        subject: true,
        expiresAt: true,
        provider: true,
        externalEnvelopeId: true,
        signers: { orderBy: { order: "asc" }, select: { id: true, fullName: true, email: true, phone: true, role: true, order: true, status: true, manualRemindedAt: true } },
      },
    }),
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }),
  ])
  if (!envelope) return NextResponse.json({ error: "Not found" }, { status: 404 })
  type Row = { id: string; fullName: string; email: string | null; phone: string | null; role: string; order: number; status: string; manualRemindedAt: Date | null }
  const signers = envelope.signers as Row[]
  const signer = signers.find((s) => s.id === ids.signerId)
  if (!signer) return NextResponse.json({ error: "Not found" }, { status: 404 })

  const now = new Date()
  if (!OPEN_ENVELOPE.includes(envelope.status) || (envelope.expiresAt && envelope.expiresAt.getTime() <= now.getTime())) {
    return NextResponse.json({ error: "This envelope is no longer out for signature", code: "ENVELOPE_CLOSED", status: envelope.status }, { status: 409 })
  }
  if (!WAITING_SIGNER.includes(signer.status)) {
    return NextResponse.json({ error: "This signer is not waiting to sign", code: "SIGNER_NOT_WAITING", status: signer.status }, { status: 409 })
  }
  // A reminder to somebody whose turn has not come would be a link that
  // answers «wait for the earlier signers».
  if (!change && signer.role === "signer" && signers.some((s) => s.role === "signer" && s.order < signer.order && s.status !== "signed")) {
    return NextResponse.json({ error: "Earlier signers have not signed yet", code: "OUT_OF_ORDER" }, { status: 409 })
  }
  if (!change && signer.manualRemindedAt) {
    const next = signer.manualRemindedAt.getTime() + MANUAL_REMINDER_GAP_MS
    if (next > now.getTime()) {
      return NextResponse.json({ error: "A reminder was sent a short while ago", code: "REMINDED_RECENTLY", nextReminderAt: new Date(next) }, { status: 429 })
    }
  }

  if (envelope.provider === DOCUSIGN) {
    // DocuSign holds the address and writes the letter: a wrong one is corrected by sending the contract again.
    if (change) return NextResponse.json({ error: "This contract is out at DocuSign: send it again to another address", code: "DOCUSIGN_CONTACT" }, { status: 409 })
    return remindAtDocuSign({ orgId, userId }, { envelopeId: envelope.id, externalEnvelopeId: envelope.externalEnvelopeId ?? "", signerId: signer.id }, now)
  }

  const next = change ?? { phone: signer.phone, email: signer.email }
  const sender = next.phone ? await signingSender().catch(() => null) : null
  const codeRequired = signer.role === "signer" && Boolean(next.phone) && signingCodeAvailable(sender)
  const exp = envelope.expiresAt ? Math.floor(envelope.expiresAt.getTime() / 1000) : Math.floor(now.getTime() / 1000) + 30 * 86_400
  const { token, tokenHash } = issueToken({ claims: { eid: envelope.id, sid: signer.id, exp }, secret })

  const audit = buildAuditEvent({
    organizationId: orgId,
    envelopeId: envelope.id,
    signerId: signer.id,
    eventType: change ? "signer_contact_changed" : "signer_reminded",
    actorType: userId ? "user" : "system",
    actorId: userId ?? undefined,
    ipAddress: req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip") ?? null,
    userAgent: req.headers.get("user-agent") ?? null,
    metadata: change
      ? {
          phoneFrom: maskSignerPhone(signer.phone) || null,
          phoneTo: maskSignerPhone(change.phone) || null,
          emailChanged: (signer.email ?? "") !== (change.email ?? ""),
          codeRequired,
        }
      : { by: "card" },
    at: now,
  })
  if (!audit.ok) {
    console.error("[esign signer] buildAuditEvent failed:", audit.error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }

  const written = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const cas = await tx.esignSigner.updateMany({
      where: { id: signer.id, envelopeId: envelope.id, organizationId: orgId, status: { in: WAITING_SIGNER }, envelope: { status: { in: OPEN_ENVELOPE } } },
      data: {
        tokenHash,
        manualRemindedAt: now,
        // A fresh link from the sender: the signer may be sent codes again (src/lib/esign/signing-code.ts).
        codeSendTotal: 0,
        ...(change
          ? {
              phone: change.phone,
              email: change.email,
              codeRequired,
              // A code sent to the old number confirms nothing any more.
              codeHash: null,
              codeExpiresAt: null,
              codeAttempts: 0,
              // What WhatsApp said about the old number is not about the new one.
              whatsappMessageId: null,
              whatsappStatus: null,
              whatsappStatusAt: null,
              whatsappError: null,
            }
          : {}),
      },
    })
    if (cas.count !== 1) return false
    await tx.esignAuditEvent.create({ data: audit.record as never })
    return true
  })
  if (!written) return NextResponse.json({ error: "The signer changed concurrently, retry", code: "CONFLICT" }, { status: 409 })

  let delivery: Awaited<ReturnType<typeof deliverSigningInvitations>> = []
  try {
    delivery = await deliverSigningInvitations(
      {
        organizationId: orgId,
        organizationName: organization?.name ?? "",
        locale: organizationLocale(organization?.settings),
        subject: envelope.subject,
        message: null,
        expiresAt: envelope.expiresAt,
        baseUrl: baseUrl(req),
        // A corrected number gets the invitation it never received; the rest is a reminder.
        kind: change ? "invitation" : "reminder",
        signers: [{ id: signer.id, fullName: signer.fullName, email: next.email, phone: next.phone, token }],
      },
      { sender: next.phone ? sender : null },
    )
  } catch (error) {
    console.error("[esign signer] best-effort delivery failed (non-fatal):", error instanceof Error ? error.name : typeof error)
  }

  const row = (await prisma.esignSigner.findFirst({ where: { id: signer.id, organizationId: orgId }, select: SIGNER_VIEW_SELECT })) as SignerRow | null
  return NextResponse.json({
    success: true,
    data: {
      signer: row ? signerView(row, now) : null,
      delivery: delivery[0] ?? null,
      signingLink: `${baseUrl(req)}/sign/${token}`,
    },
  })
}
