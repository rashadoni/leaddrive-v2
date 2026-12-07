/**
 * Signing a price protocol or an acceptance act (owner 2026-11-25, mock
 * «Протокол цены и акт») — the contract's own e-sign flow, pointed at a document.
 *
 * POST   { signers, subject?, message?, expiresInDays?, lang? }
 *        — freezes the document's text (signedBody + its SHA-256) and the facts it
 *          names (signedFacts), makes an
 *          envelope of the contract that names the document and carries that
 *          hash as boundContentHash, issues each signer's HMAC token and sends
 *          the links. The document becomes «in_signing» and can no longer be
 *          edited: what is signed is what was sent. All of it in one
 *          transaction, under a lock on the contract row.
 * GET    — this document's envelopes with their signers (never tokens or payloads).
 * DELETE — recalls the document from signing: the open envelope is voided,
 *          the unsigned links die, and the document is a draft again.
 *
 * The public signing route (src/app/api/v1/sign/[token]) shows the frozen
 * text, checks its hash and, when everyone signed, marks the document signed —
 * the contract itself is never touched by a document's envelope.
 */
import { NextResponse } from "next/server"
import { createHash } from "crypto"
import { z } from "zod"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { issueToken } from "@/lib/esign/token-issuer"
import { buildAuditEvent } from "@/lib/esign/audit-event-builder"
import { canEnvelopeTransition } from "@/lib/esign/state-machine"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { deliverSigningInvitations } from "@/lib/esign/invitation-delivery"
import { readSignerContact, signerCountryCode } from "@/lib/esign/signer-contact"
import { SIGNER_VIEW_SELECT, signerView, type SignerRow } from "@/lib/esign/signer-view"
import { signingCodeAvailable, signingSender } from "@/lib/esign/whatsapp-delivery"
import { documentSigningText, documentWords } from "@/lib/clm/contract-documents"
import { DOCUMENT_SELECT, LINE_SELECT, STAGE_SELECT, documentFacts, lineRow, loadContractForDocuments, loadInvoiceSettings } from "@/lib/clm/contract-documents-server"
import { amendmentReadiness, documentLayoutOf } from "@/lib/clm/contract-amendment-server"
import { documentSigningRefusal } from "@/lib/clm/document-pack"
import { documentSnapshot } from "@/lib/clm/document-snapshot"
import type { EnvelopeStatus } from "@/lib/esign/types"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"

type Params = { params: Promise<{ id: string; docId: string }> }

// The signing link's host: configuration first, the request only as the last resort
// (src/lib/esign/signing-base-url.ts).
const baseUrl = signingBaseUrl

class Conflict extends Error {}
/** The contract's status does not let this document be signed (document-pack.ts, documentSigningRefusal). */
class Held extends Error {
  constructor(readonly code: "CONTRACT_NOT_SIGNED" | "CONTRACT_CLOSED", readonly contractStatus: string) { super(code) }
}
const heldAnswer = (code: "CONTRACT_NOT_SIGNED" | "CONTRACT_CLOSED", status: string) =>
  NextResponse.json(
    { error: code === "CONTRACT_CLOSED" ? "The contract is closed" : "The contract is not signed yet", code, status },
    { status: 409 },
  )

const SIGNER_SELECT = SIGNER_VIEW_SELECT

export const GET = withRlsAuth("contracts", "read", async (_req, { orgId }, { params }: Params) => {
  const { id: contractId, docId } = await params
  try {
    const doc = await prisma.contractDocument.findFirst({ where: { id: docId, contractId, organizationId: orgId }, select: { id: true, contentHash: true } })
    if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const envelopes = await prisma.esignEnvelope.findMany({
      where: { organizationId: orgId, contractId, documentId: docId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        subject: true,
        status: true,
        sentAt: true,
        completedAt: true,
        expiresAt: true,
        voidedAt: true,
        boundContentHash: true,
        signers: { orderBy: { order: "asc" }, select: SIGNER_SELECT },
      },
    })
    return NextResponse.json({
      success: true,
      data: {
        envelopes: envelopes.map((envelope: { signers: SignerRow[] }) => ({ ...envelope, signers: envelope.signers.map((s) => signerView(s)) })),
      },
    })
  } catch (e) {
    console.error("[documents/:docId/esign GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

// A mobile number (WhatsApp), an e-mail, or both — `readSignerContact` decides.
const signerSchema = z.object({
  fullName: z.string().trim().min(1).max(255),
  email: z.string().max(254).nullish(),
  phone: z.string().max(40).nullish(),
  order: z.number().int().positive().optional(),
  role: z.enum(["signer", "cc", "copy"]).optional().default("signer"),
})

const postSchema = z.object({
  signers: z.array(signerSchema).min(1).max(10),
  subject: z.string().trim().min(1).max(500).optional(),
  message: z.string().max(2000).optional(),
  expiresInDays: z.number().int().positive().max(365).optional().default(30),
  lang: z.enum(["az", "ru", "en"]).optional().default("az"),
})

export const POST = withRlsAuth("contracts", "write", async (req, { orgId, userId }, { params }: Params) => {
  const { id: contractId, docId } = await params
  const parsed = postSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const input = parsed.data
  if (!input.signers.some((s) => s.role === "signer")) {
    return NextResponse.json({ error: "At least one signer is required", code: "NO_SIGNER" }, { status: 400 })
  }
  const secret = process.env.ESIGN_SECRET
  if (!secret) return NextResponse.json({ error: "E-sign is not configured (missing secret)", errorKey: "esignNotConfigured" }, { status: 500 })

  try {
    const [doc, contract, settings, organization] = await Promise.all([
      prisma.contractDocument.findFirst({
        where: { id: docId, contractId, organizationId: orgId },
        select: { ...DOCUMENT_SELECT, lines: { orderBy: { position: "asc" }, select: LINE_SELECT }, paymentStages: { orderBy: { position: "asc" }, select: STAGE_SELECT } },
      }),
      loadContractForDocuments(orgId, contractId),
      loadInvoiceSettings(orgId),
      prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }),
    ])
    if (!doc || !contract) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const countryCode = signerCountryCode(organizationTimezone(organization?.settings))
    const signerInputs: Array<{ fullName: string; email: string | null; phone: string | null; order?: number; role: "signer" | "cc" | "copy" }> = []
    for (const [index, raw] of input.signers.entries()) {
      const contact = readSignerContact(raw, countryCode)
      if (!contact.ok) {
        return NextResponse.json({ error: "A signer needs a mobile number or an e-mail", code: "SIGNER_CONTACT", problem: contact.problem, index }, { status: 400 })
      }
      signerInputs.push({ fullName: raw.fullName, email: contact.email, phone: contact.phone, order: raw.order, role: raw.role })
    }
    // A signer with a number confirms by a code — where a code can be sent.
    const sender = signerInputs.some((s) => s.phone) ? await signingSender().catch(() => null) : null
    const codeAvailable = signingCodeAvailable(sender)

    if (doc.status !== "draft") return NextResponse.json({ error: "Only a draft goes for signing", code: "NOT_DRAFT", status: doc.status }, { status: 409 })
    // An act confirms work under a contract, a protocol prices it: either is signed once the contract has taken
    // effect — and a protocol not under a contract that is over — though the drafts may be made ahead with the contract
    // («Создать документы», src/lib/clm/document-pack.ts `documentSigningRefusal`). Read again under the lock below.
    const held = documentSigningRefusal(doc.kind, contract.status)
    if (held) return heldAnswer(held, contract.status)
    if (doc.kind === "amendment") {
      // An amendment changes a contract in force, and only once it says what it changes.
      if (contract.status !== "active" && contract.status !== "renewing") {
        return NextResponse.json({ error: "The contract is not in force", code: "CONTRACT_NOT_IN_FORCE", status: contract.status }, { status: 409 })
      }
      const problem = await amendmentReadiness(prisma, orgId, contractId, doc)
      if (problem) return NextResponse.json({ error: "The amendment is not complete", code: problem }, { status: 400 })
    } else if (doc.lines.length === 0) {
      return NextResponse.json({ error: "The document has no lines", code: "NO_LINES" }, { status: 400 })
    }

    const facts = documentFacts(doc, contract, settings)
    const lines = doc.lines.map(lineRow)
    // A protocol in sections signs its sections and payment order too (src/lib/clm/payment-schedule.ts);
    // an amendment, its paragraphs (src/lib/clm/contract-amendment.ts).
    const layout = await documentLayoutOf(orgId, doc, lines, input.lang)
    const body = documentSigningText(facts, lines, doc.currency, input.lang, layout)
    const contentHash = createHash("sha256").update(body).digest("hex")
    const words = documentWords(facts, input.lang)
    const subject = input.subject ?? `${words.title} — ${contract.contractNumber}`
    const now = new Date()
    const expiresAt = new Date(now.getTime() + input.expiresInDays * 86_400_000)
    const ip = req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip") ?? null
    const ua = req.headers.get("user-agent") ?? null
    const tokens = new Map<string, string>()

    const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${contractId} AND "organizationId" = ${orgId} FOR UPDATE`
      // The contract as it stands now, not as it was read: cancelled or terminated meanwhile, nothing goes out.
      const lockedContract = await tx.contract.findFirst({ where: { id: contractId, organizationId: orgId }, select: { status: true } })
      const heldNow = documentSigningRefusal(doc.kind, lockedContract?.status ?? contract.status)
      if (heldNow) throw new Held(heldNow, lockedContract?.status ?? contract.status)
      const envelope = await tx.esignEnvelope.create({
        data: { organizationId: orgId, contractId, documentId: docId, subject, message: input.message ?? null, status: "created", expiresAt, createdBy: userId },
      })
      const signers = []
      for (const [index, s] of signerInputs.entries()) {
        signers.push(
          await tx.esignSigner.create({
            data: {
              organizationId: orgId,
              envelopeId: envelope.id,
              fullName: s.fullName,
              email: s.email,
              phone: s.phone,
              order: s.order ?? index + 1,
              role: s.role,
              status: "pending",
              codeRequired: s.role === "signer" && Boolean(s.phone) && codeAvailable,
            },
          }),
        )
      }
      const exp = Math.floor(expiresAt.getTime() / 1000)
      for (const signer of signers) {
        const { token, tokenHash } = issueToken({ claims: { eid: envelope.id, sid: signer.id, exp }, secret })
        tokens.set(signer.id, token)
        const cas = await tx.esignSigner.updateMany({ where: { id: signer.id, status: "pending" }, data: { tokenHash, status: "sent" } })
        if (cas.count !== 1) throw new Conflict("Signer state changed concurrently")
      }
      if (!canEnvelopeTransition("created", "sent").ok) throw new Conflict("Envelope cannot be sent")
      const sent = await tx.esignEnvelope.updateMany({
        where: { id: envelope.id, status: "created" },
        data: { status: "sent", sentAt: now, boundContentHash: contentHash },
      })
      if (sent.count !== 1) throw new Conflict("Envelope state changed concurrently")
      // The document freezes only if it is still the draft we read: an edit in between refuses the send.
      const frozen = await tx.contractDocument.updateMany({
        where: { id: docId, contractId, organizationId: orgId, status: "draft", updatedAt: doc.updatedAt },
        // The facts the text was built from stay with it: the signed copy prints them, not later requisites
        // (src/lib/clm/document-snapshot.ts). A recall leaves them; the next send writes them again.
        data: { status: "in_signing", signedBody: body, contentHash, signedFacts: documentSnapshot(facts) },
      })
      if (frozen.count !== 1) throw new Conflict("The document changed while it was being sent — open it again")
      for (const [eventType, meta] of [
        ["envelope_created", { contractId, documentId: docId }],
        ["envelope_sent", { contractId, documentId: docId, signerCount: signers.length }],
      ] as const) {
        const audit = buildAuditEvent({
          organizationId: orgId,
          envelopeId: envelope.id,
          signerId: null,
          eventType,
          actorType: userId ? "user" : "system",
          actorId: userId ?? undefined,
          ipAddress: ip,
          userAgent: ua,
          metadata: meta,
          at: now,
        })
        if (!audit.ok) throw new Error(`buildAuditEvent ${eventType} failed: ${audit.error}`)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await tx.esignAuditEvent.create({ data: audit.record as any })
      }
      return { envelope: { id: envelope.id, subject, status: "sent", sentAt: now, expiresAt }, signers }
    })

    const sent = result.signers as Array<{ id: string; fullName: string; email: string | null; phone: string | null }>
    const links = sent.map((s) => ({
      signerId: s.id,
      fullName: s.fullName,
      email: s.email,
      phone: s.phone,
      signingLink: `${baseUrl(req)}/sign/${tokens.get(s.id)}`,
    }))
    let delivery: Awaited<ReturnType<typeof deliverSigningInvitations>> = []
    try {
      delivery = await deliverSigningInvitations(
        {
          organizationId: orgId,
          organizationName: organization?.name ?? "",
          locale: organizationLocale(organization?.settings),
          subject,
          message: input.message ?? null,
          expiresAt,
          baseUrl: baseUrl(req),
          kind: "invitation",
          signers: sent.map((s) => ({ ...s, token: tokens.get(s.id) ?? "" })),
        },
        { sender },
      )
    } catch (err) {
      console.error("[documents/:docId/esign POST] best-effort delivery failed (non-fatal):", err instanceof Error ? err.name : typeof err)
    }
    let signerRows = result.signers as SignerRow[]
    try {
      const fresh = await prisma.esignSigner.findMany({
        where: { envelopeId: result.envelope.id, organizationId: orgId },
        orderBy: { order: "asc" },
        select: SIGNER_VIEW_SELECT,
      })
      if (Array.isArray(fresh)) signerRows = fresh as SignerRow[]
    } catch {
      // the rows of the transaction stand in
    }
    logAudit(orgId, "send_for_signature", "contract_document", docId, subject, { newValue: { envelopeId: result.envelope.id, contentHash }, ...(userId ? { userId } : {}) })
    return NextResponse.json(
      { success: true, data: { envelope: result.envelope, signers: signerRows.map((row) => signerView(row)), signingLinks: links, delivery } },
      { status: 201 },
    )
  } catch (e) {
    if (e instanceof Held) return heldAnswer(e.code, e.contractStatus)
    if (e instanceof Conflict) return NextResponse.json({ error: e.message, code: "CONFLICT" }, { status: 409 })
    console.error("[documents/:docId/esign POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const DELETE = withRlsAuth("contracts", "write", async (req, { orgId, userId }, { params }: Params) => {
  const { id: contractId, docId } = await params
  try {
    const doc = await prisma.contractDocument.findFirst({ where: { id: docId, contractId, organizationId: orgId }, select: { id: true, status: true } })
    if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (doc.status !== "in_signing") return NextResponse.json({ error: "The document is not in signing", code: "NOT_IN_SIGNING", status: doc.status }, { status: 409 })
    const now = new Date()
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${contractId} AND "organizationId" = ${orgId} FOR UPDATE`
      const open = await tx.esignEnvelope.findMany({
        where: { organizationId: orgId, contractId, documentId: docId, status: { in: ["created", "sent", "in_progress"] } },
        select: { id: true, status: true },
      })
      for (const env of open) {
        if (!canEnvelopeTransition(env.status as EnvelopeStatus, "voided").ok) continue
        const voided = await tx.esignEnvelope.updateMany({
          where: { id: env.id, status: env.status },
          data: { status: "voided", voidedAt: now, voidedBy: userId ?? "system", voidReason: "recalled" },
        })
        if (voided.count !== 1) throw new Conflict("The envelope changed concurrently")
        // Every unsigned link dies with the envelope.
        await tx.esignSigner.updateMany({ where: { envelopeId: env.id, status: { in: ["pending", "sent", "viewed"] } }, data: { tokenHash: null } })
        const audit = buildAuditEvent({
          organizationId: orgId,
          envelopeId: env.id,
          signerId: null,
          eventType: "envelope_voided",
          actorType: userId ? "user" : "system",
          actorId: userId ?? undefined,
          ipAddress: req.headers.get("x-forwarded-for") ?? null,
          userAgent: req.headers.get("user-agent") ?? null,
          metadata: { documentId: docId, reason: "recalled" },
          at: now,
        })
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (audit.ok) await tx.esignAuditEvent.create({ data: audit.record as any })
      }
      const back = await tx.contractDocument.updateMany({
        where: { id: docId, contractId, organizationId: orgId, status: "in_signing" },
        data: { status: "draft", signedBody: null, contentHash: null },
      })
      if (back.count !== 1) throw new Conflict("The document changed concurrently")
    })
    logAudit(orgId, "recall_signature", "contract_document", docId, docId, userId ? { userId } : undefined)
    return NextResponse.json({ success: true })
  } catch (e) {
    if (e instanceof Conflict) return NextResponse.json({ error: e.message, code: "CONFLICT" }, { status: 409 })
    console.error("[documents/:docId/esign DELETE]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
