/**
 * One signer of an envelope that is still out for signature — a contract's, or
 * its price protocol's or act's (owner 2026-12-01, «Подпись с кодом в WhatsApp»).
 *
 * POST  …/esign/:envelopeId/signers/:signerId — «Напомнить»: the link again,
 *        by WhatsApp and e-mail, no sooner than three hours after the last.
 * PATCH …/esign/:envelopeId/signers/:signerId — a corrected number or address,
 *        and the link sent to it at once (a number WhatsApp refused is the
 *        usual reason).
 *
 * Both issue a fresh token, as the scheduled reminder does: the earlier link
 * stops working, so a link that went to a wrong number is dead the moment the
 * number is corrected.
 *
 * Whether the signer confirms by code follows the number: a signer given a
 * number confirms by a code sent to it (where a code can be sent), and one
 * whose number is taken away signs by the link alone — the sender's decision,
 * written to the audit trail with who made it.
 */
import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { issueToken } from "@/lib/esign/token-issuer"
import { buildAuditEvent } from "@/lib/esign/audit-event-builder"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { deliverSigningInvitations } from "@/lib/esign/invitation-delivery"
import { maskSignerPhone, readSignerContact, signerCountryCode } from "@/lib/esign/signer-contact"
import { MANUAL_REMINDER_GAP_MS, SIGNER_VIEW_SELECT, signerView, type SignerRow } from "@/lib/esign/signer-view"
import { signingCodeAvailable, signingSender } from "@/lib/esign/whatsapp-delivery"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"

type Params = { params: Promise<{ id: string; envelopeId: string; signerId: string }> }

// The signing link's host: configuration first, the request only as the last resort
// (src/lib/esign/signing-base-url.ts).
const baseUrl = signingBaseUrl

const OPEN_ENVELOPE = ["sent", "in_progress"]
const WAITING_SIGNER = ["sent", "viewed"]

const patchSchema = z.object({
  phone: z.string().max(40).nullish(),
  email: z.string().max(254).nullish(),
})

async function resend(
  req: NextRequest,
  ctx: { orgId: string; userId: string | null },
  ids: { contractId: string; envelopeId: string; signerId: string },
  change: { phone: string | null; email: string | null } | null,
) {
  const { orgId, userId } = ctx
  const secret = process.env.ESIGN_SECRET
  if (!secret) return NextResponse.json({ error: "E-sign is not configured (missing secret)", errorKey: "esignNotConfigured" }, { status: 500 })

  const [envelope, organization] = await Promise.all([
    prisma.esignEnvelope.findFirst({
      where: { id: ids.envelopeId, contractId: ids.contractId, organizationId: orgId },
      select: {
        id: true,
        status: true,
        subject: true,
        expiresAt: true,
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

export const POST = withRlsAuth("contracts", "write", async (req, { orgId, userId }, { params }: Params) => {
  const { id: contractId, envelopeId, signerId } = await params
  try {
    return await resend(req, { orgId, userId: userId ?? null }, { contractId, envelopeId, signerId }, null)
  } catch (error) {
    console.error("[esign signer POST]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const PATCH = withRlsAuth("contracts", "write", async (req, { orgId, userId }, { params }: Params) => {
  const { id: contractId, envelopeId, signerId } = await params
  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  try {
    const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
    const contact = readSignerContact(parsed.data, signerCountryCode(organizationTimezone(organization?.settings)))
    if (!contact.ok) {
      return NextResponse.json({ error: "A signer needs a mobile number or an e-mail", code: "SIGNER_CONTACT", problem: contact.problem }, { status: 400 })
    }
    return await resend(req, { orgId, userId: userId ?? null }, { contractId, envelopeId, signerId }, { phone: contact.phone, email: contact.email })
  } catch (error) {
    console.error("[esign signer PATCH]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
