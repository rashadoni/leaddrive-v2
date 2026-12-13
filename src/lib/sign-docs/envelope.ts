/**
 * A document from «İmzalar» on its way: sent, passed from one signer to the
 * next, recalled.
 *
 * Unlike a contract, whose signers all get their links at once, here the next
 * person gets the link when the one before has signed (the owner's mock,
 * 2026-12-13: «növbəti şəxs linki əvvəlki imzalayandan sonra alır»). Until
 * then a signer is `pending` and has no token at all; `inviteNextSigner` gives
 * it to them inside the very transaction that takes the previous signature, so
 * no signature can land without the next person having a link to be sent.
 *
 * Who only receives a copy (`copy`) gets nothing before the end; then the
 * finished PDF goes to everybody (src/lib/esign/signed-copy.ts).
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import type { Locale } from "@/i18n/routing"
import type { WhatsAppConfig } from "@/lib/whatsapp"
import { issueToken } from "@/lib/esign/token-issuer"
import { buildAuditEvent } from "@/lib/esign/audit-event-builder"
import { deliverSigningInvitations, type SignerDelivery } from "@/lib/esign/invitation-delivery"
import type { AuditEventType } from "@/lib/esign/types"
import { notifySignTurn } from "@/lib/sign-docs/notify"
import type { DraftCopy } from "@/lib/sign-docs/places"

export const OPEN_ENVELOPE_STATUSES = ["created", "sent", "in_progress"]

export class SignDocumentConflict extends Error {
  constructor(readonly code: "ALREADY_SENT" | "CHANGED" | "NOT_OPEN") {
    super(code)
    this.name = "SignDocumentConflict"
  }
}

export interface Actor {
  userId: string | null
  ip: string | null
  ua: string | null
}

export interface InvitedNext {
  id: string
  fullName: string
  email: string | null
  phone: string | null
  userId: string | null
  token: string
}

async function audit(
  tx: Prisma.TransactionClient,
  input: { orgId: string; envelopeId: string; signerId?: string | null; event: AuditEventType; actor: Actor | null; metadata?: Record<string, unknown>; at: Date },
) {
  const built = buildAuditEvent({
    organizationId: input.orgId,
    envelopeId: input.envelopeId,
    signerId: input.signerId ?? null,
    eventType: input.event,
    actorType: input.actor?.userId ? "user" : "system",
    actorId: input.actor?.userId ?? null,
    ipAddress: input.actor?.ip ?? null,
    userAgent: input.actor?.ua ?? null,
    metadata: input.metadata ?? {},
    at: input.at,
  })
  if (!built.ok) throw new Error(`buildAuditEvent ${input.event} failed: ${built.error}`)
  await tx.esignAuditEvent.create({ data: built.record as never })
}

/**
 * The first signer still without a link gets one, when everybody before them
 * has signed. Runs inside the caller's transaction; the token goes out only
 * after it commits (`deliverToSigner`).
 */
export async function inviteNextSigner(
  tx: Prisma.TransactionClient,
  input: { orgId: string; envelopeId: string; expiresAt: Date | null; secret: string; at: Date; actor?: Actor | null },
): Promise<InvitedNext | null> {
  const signers = await tx.esignSigner.findMany({
    where: { envelopeId: input.envelopeId, organizationId: input.orgId, role: "signer" },
    orderBy: { order: "asc" },
    select: { id: true, fullName: true, email: true, phone: true, userId: true, status: true },
  })
  const next = signers.find((s) => s.status !== "signed")
  if (!next || next.status !== "pending") return null
  const exp = Math.floor((input.expiresAt?.getTime() ?? input.at.getTime() + 30 * 86_400_000) / 1000)
  const { token, tokenHash } = issueToken({ claims: { eid: input.envelopeId, sid: next.id, exp }, secret: input.secret })
  const cas = await tx.esignSigner.updateMany({
    where: { id: next.id, status: "pending" },
    // The scheduled reminder counts its three days from here, not from the first person's sending.
    data: { status: "sent", tokenHash, lastRemindedAt: input.at },
  })
  if (cas.count !== 1) return null
  await audit(tx, { orgId: input.orgId, envelopeId: input.envelopeId, signerId: next.id, event: "signer_invited", actor: input.actor ?? null, at: input.at })
  return { id: next.id, fullName: next.fullName, email: next.email, phone: next.phone, userId: next.userId, token }
}

/** The link to whoever was just invited: WhatsApp, e-mail and — for a colleague — the bell. */
export async function deliverToSigner(
  input: {
    orgId: string
    organizationName: string
    locale: Locale
    document: { id: string; title: string }
    message: string | null
    expiresAt: Date | null
    baseUrl: string
    signer: InvitedNext
    /** A person pressing «send» does not need a bell about the document in front of them. */
    skipBellFor?: string | null
  },
  deps: { sender?: WhatsAppConfig | null } = {},
): Promise<SignerDelivery | null> {
  const { signer } = input
  if (signer.userId && signer.userId !== input.skipBellFor) await notifySignTurn(input.orgId, signer.userId, input.document)
  if (!signer.phone && !signer.email) return null
  const [delivery] = await deliverSigningInvitations(
    {
      organizationId: input.orgId,
      organizationName: input.organizationName,
      locale: input.locale,
      subject: input.document.title,
      message: input.message,
      expiresAt: input.expiresAt,
      baseUrl: input.baseUrl,
      kind: "invitation",
      signers: [{ id: signer.id, fullName: signer.fullName, email: signer.email, phone: signer.phone, token: signer.token }],
    },
    deps,
  )
  return delivery ?? null
}

export interface ReadySigner {
  fullName: string
  phone: string | null
  email: string | null
  userId: string | null
}

/**
 * The draft becomes an envelope, in one transaction on the locked document:
 * two presses of «send» send once. The hash the signers will be held to is
 * the uploaded file's.
 */
export const createSignEnvelope = (input: SendInput) => prisma.$transaction((tx: Prisma.TransactionClient) => createSignEnvelopeIn(tx, input)) as ReturnType<typeof createSignEnvelopeIn>

export interface SendInput {
  orgId: string
  documentId: string
  /** As the sender saw it: an edit in another tab refuses the send. */
  updatedAt: Date
  signers: ReadySigner[]
  copies: Array<Omit<DraftCopy, "phone" | "email"> & { phone: string | null; email: string | null }>
  codeAvailable: boolean
  message: string | null
  expiresAt: Date
  secret: string
  actor: Actor
  now: Date
}

/** The same inside the caller's transaction: one sending to many people makes all its envelopes or none. */
export async function createSignEnvelopeIn(tx: Prisma.TransactionClient, input: SendInput): Promise<{ envelopeId: string; invited: InvitedNext }> {
  await tx.$queryRaw`SELECT id FROM "sign_documents" WHERE id = ${input.documentId} AND "organizationId" = ${input.orgId} FOR UPDATE`
  const document = await tx.signDocument.findFirst({
    where: { id: input.documentId, organizationId: input.orgId },
    select: { title: true, fileHash: true, updatedAt: true, envelopes: { where: { status: { in: [...OPEN_ENVELOPE_STATUSES, "completed"] } }, select: { id: true, status: true, expiresAt: true } } },
  })
  if (!document) throw new SignDocumentConflict("CHANGED")
  const open = (document.envelopes as Array<{ id: string; status: string; expiresAt: Date | null }>)
  if (open.some((e) => e.status === "completed" || !e.expiresAt || e.expiresAt > input.now)) throw new SignDocumentConflict("ALREADY_SENT")
  if (document.updatedAt.getTime() !== input.updatedAt.getTime()) throw new SignDocumentConflict("CHANGED")
  // One whose link has run out is closed here, so a document never has two envelopes out.
  if (open.length > 0) {
    await tx.esignEnvelope.updateMany({ where: { id: { in: open.map((e) => e.id) } }, data: { status: "expired" } })
    await tx.esignSigner.updateMany({ where: { envelopeId: { in: open.map((e) => e.id) }, status: { in: ["pending", "sent", "viewed"] } }, data: { tokenHash: null } })
    for (const envelope of open) await audit(tx, { orgId: input.orgId, envelopeId: envelope.id, event: "envelope_expired", actor: input.actor, at: input.now })
  }
  const envelope = await tx.esignEnvelope.create({
    data: {
      organizationId: input.orgId,
      signDocumentId: input.documentId,
      subject: document.title,
      message: input.message,
      status: "sent",
      sentAt: input.now,
      expiresAt: input.expiresAt,
      boundContentHash: document.fileHash,
      createdBy: input.actor.userId,
    },
    select: { id: true },
  })
  const rows = [
    ...input.signers.map((s) => ({ ...s, role: "signer", codeRequired: Boolean(s.phone) && input.codeAvailable })),
    ...input.copies.map((c) => ({ ...c, userId: null, role: "copy", codeRequired: false })),
  ]
  for (const [index, row] of rows.entries()) {
    await tx.esignSigner.create({
      data: { organizationId: input.orgId, envelopeId: envelope.id, order: index + 1, status: "pending", ...row },
    })
  }
  await audit(tx, { orgId: input.orgId, envelopeId: envelope.id, event: "envelope_created", actor: input.actor, metadata: { signDocumentId: input.documentId }, at: input.now })
  await audit(tx, { orgId: input.orgId, envelopeId: envelope.id, event: "envelope_sent", actor: input.actor, metadata: { signDocumentId: input.documentId, signerCount: input.signers.length }, at: input.now })
  const invited = await inviteNextSigner(tx, { orgId: input.orgId, envelopeId: envelope.id, expiresAt: input.expiresAt, secret: input.secret, at: input.now, actor: input.actor })
  if (!invited) throw new Error("the first signer was not invited")
  return { envelopeId: envelope.id, invited }
}

/** The sender takes it back: every link dies, the document is a draft again. */
export async function recallSignDocument(input: { orgId: string; documentId: string; actor: Actor; now: Date }): Promise<void> {
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM "sign_documents" WHERE id = ${input.documentId} AND "organizationId" = ${input.orgId} FOR UPDATE`
    const open: Array<{ id: string }> = await tx.esignEnvelope.findMany({
      where: { organizationId: input.orgId, signDocumentId: input.documentId, status: { in: OPEN_ENVELOPE_STATUSES } },
      select: { id: true },
    })
    if (open.length === 0) throw new SignDocumentConflict("NOT_OPEN")
    for (const envelope of open) {
      const voided = await tx.esignEnvelope.updateMany({
        where: { id: envelope.id, status: { in: OPEN_ENVELOPE_STATUSES } },
        data: { status: "voided", voidedAt: input.now, voidedBy: input.actor.userId ?? "system", voidReason: "recalled" },
      })
      if (voided.count !== 1) throw new SignDocumentConflict("NOT_OPEN")
      await tx.esignSigner.updateMany({ where: { envelopeId: envelope.id, status: { in: ["pending", "sent", "viewed"] } }, data: { tokenHash: null } })
      await audit(tx, { orgId: input.orgId, envelopeId: envelope.id, event: "envelope_voided", actor: input.actor, metadata: { reason: "recalled" }, at: input.now })
    }
  })
}
