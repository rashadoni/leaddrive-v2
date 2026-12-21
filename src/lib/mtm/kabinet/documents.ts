/**
 * The employee's own documents in «Kabinetim»: what HR sent them to sign (src/lib/mtm/employee-documents-store.ts)
 * and what they have signed. The employee is the last signer of such a document — the store puts them there.
 *
 * «İmzala» opens the same signing page as the WhatsApp link, with the same code: the kabinet mints a fresh link for
 * the person's own signer row, so the one in their WhatsApp stops working (as after «Xatırlat»). The kabinet does
 * not sign anything itself.
 */
import { NextRequest } from "next/server"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { issueToken } from "@/lib/esign/token-issuer"
import { issueCopyToken } from "@/lib/esign/copy-token"
import { buildAuditEvent } from "@/lib/esign/audit-event-builder"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"
import { documentStatus, type SignDocumentStatus } from "@/lib/sign-docs/view"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { requireAttendanceSelf, type AttendanceSelf } from "@/lib/mtm/attendance-self-access"

type Tx = Prisma.TransactionClient

/** Where the person stands on one document. */
export type KabinetDocumentState =
  /** It is their turn: «İmzala». */
  | "turn"
  /** Somebody from the company signs first. */
  | "after_company"
  | "signed"
  | "declined"
  /** Recalled, expired, or nobody signs any more. */
  | "closed"

export interface KabinetDocument {
  id: string
  title: string
  source: string
  templateKey: string | null
  orderNumber: string | null
  leaveOrderNumber: string | null
  sentAt: string | null
  status: SignDocumentStatus
  state: KabinetDocumentState
  /** When the person signed their own part. */
  signedAt: string | null
  expiresAt: string | null
}

const OPEN_ENVELOPE = ["sent", "in_progress"]
const WAITING_SIGNER = ["sent", "viewed"]

const OWN_SELECT = {
  signDocumentId: true, source: true, createdAt: true, templateKey: true, orderNumber: true,
  leaveOrder: { select: { number: true } },
  signDocument: { select: { id: true, title: true, envelopes: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: {
    id: true, status: true, sentAt: true, expiresAt: true,
    signers: { where: { role: "signer" }, orderBy: { order: "asc" }, select: { id: true, order: true, status: true, signedAt: true } },
  } } } },
} satisfies Prisma.MtmEmployeeSignDocumentSelect
type OwnLink = Prisma.MtmEmployeeSignDocumentGetPayload<{ select: typeof OWN_SELECT }>

function stateOf(link: OwnLink, now: Date): { row: KabinetDocument; envelopeId: string | null; signerId: string | null } {
  const envelope = link.signDocument.envelopes[0] ?? null
  const status = documentStatus(envelope, now)
  const signers = envelope?.signers ?? []
  const mine = signers.at(-1) ?? null
  const before = mine ? signers.filter((signer) => signer.order < mine.order) : []
  const state: KabinetDocumentState = !mine ? "closed"
    : mine.status === "signed" ? "signed"
      : mine.status === "declined" ? "declined"
        : status !== "waiting" ? "closed"
          // Before their turn the person's row is not out yet (its link goes when the earlier ones sign).
          : before.some((signer) => signer.status !== "signed") ? "after_company"
            : WAITING_SIGNER.includes(mine.status) ? "turn" : "closed"
  return {
    envelopeId: envelope?.id ?? null,
    signerId: mine?.id ?? null,
    row: {
      id: link.signDocument.id,
      title: link.signDocument.title,
      source: link.source,
      templateKey: link.templateKey ?? null,
      orderNumber: link.orderNumber ?? null,
      leaveOrderNumber: link.leaveOrder?.number ?? null,
      sentAt: envelope?.sentAt?.toISOString() ?? null,
      status,
      state,
      signedAt: mine?.signedAt?.toISOString() ?? null,
      expiresAt: envelope?.expiresAt?.toISOString() ?? null,
    },
  }
}

/** How many a person keeps on the kabinet: a working life of orders fits; more is the HR page's. */
const SHOWN = 200

async function ownLinks(tx: Tx, self: AttendanceSelf) {
  return tx.mtmEmployeeSignDocument.findMany({
    where: { organizationId: self.organizationId, agentId: self.agentId, signDocument: { envelopes: { some: {} } } },
    orderBy: [{ createdAt: "desc" }, { signDocumentId: "desc" }], take: SHOWN, select: OWN_SELECT,
  }) as Promise<OwnLink[]>
}

/** Waiting for the person first, then everything else, newest first. */
export async function readOwnDocuments(self: AttendanceSelf, now = new Date()): Promise<{ toSign: KabinetDocument[]; documents: KabinetDocument[] }> {
  return prisma.$transaction(async (tx: Tx) => {
    await requireAttendanceSelf(tx, self)
    const rows = (await ownLinks(tx, self)).map((link) => stateOf(link, now).row)
    return {
      // The person's own turn first: what they can do now, then what waits for the company.
      toSign: [...rows.filter((row) => row.state === "turn"), ...rows.filter((row) => row.state === "after_company")],
      documents: rows.filter((row) => row.state !== "turn" && row.state !== "after_company"),
    }
  })
}

/** For the panel: how many wait for the person's own signature now. */
export async function countOwnDocuments(tx: Tx, self: AttendanceSelf, now = new Date()): Promise<{ turn: number; signed: number; first: { id: string; title: string } | null }> {
  const rows = (await ownLinks(tx, self)).map((link) => stateOf(link, now).row)
  const turn = rows.filter((row) => row.state === "turn")
  return { turn: turn.length, signed: rows.filter((row) => row.state === "signed").length, first: turn[0] ? { id: turn[0].id, title: turn[0].title } : null }
}

async function ownDocument(tx: Tx, self: AttendanceSelf, documentId: string, now: Date) {
  const link = await tx.mtmEmployeeSignDocument.findFirst({ where: { organizationId: self.organizationId, agentId: self.agentId, signDocumentId: documentId }, select: OWN_SELECT }) as OwnLink | null
  if (!link) throw new AttendanceRequestError("KABINET_DOCUMENT_NOT_FOUND", 404)
  return stateOf(link, now)
}

/**
 * A fresh signing link for the person's own turn. It is the signing page every signer gets — with the WhatsApp code
 * where the document asks for it — so the kabinet proves nothing the link did not prove before.
 */
export async function openOwnSigning(req: NextRequest, self: AttendanceSelf, documentId: string, now = new Date(), via: "kabinet" | "time" = "kabinet"): Promise<{ url: string }> {
  const secret = process.env.ESIGN_SECRET
  if (!secret) throw new AttendanceRequestError("KABINET_SIGNING_UNAVAILABLE", 503)
  const opened = await prisma.$transaction(async (tx: Tx) => {
    await requireAttendanceSelf(tx, self)
    const own = await ownDocument(tx, self, documentId, now)
    if (own.row.state === "after_company") throw new AttendanceRequestError("KABINET_DOCUMENT_NOT_YOUR_TURN", 409)
    if (own.row.state !== "turn" || !own.envelopeId || !own.signerId) throw new AttendanceRequestError("KABINET_DOCUMENT_NOT_WAITING", 409)
    const expiresAt = own.row.expiresAt ? new Date(own.row.expiresAt) : null
    const exp = expiresAt ? Math.floor(expiresAt.getTime() / 1000) : Math.floor(now.getTime() / 1000) + 30 * 86_400
    const { token, tokenHash } = issueToken({ claims: { eid: own.envelopeId, sid: own.signerId, exp }, secret })
    const audit = buildAuditEvent({
      organizationId: self.organizationId, envelopeId: own.envelopeId, signerId: own.signerId,
      eventType: "signer_reminded", actorType: "signer", actorId: own.signerId,
      ipAddress: req.headers.get("x-real-ip") ?? null, userAgent: req.headers.get("user-agent") ?? null,
      // Not a reminder from HR: the person opened their own document — from the kabinet or from the Time app.
      metadata: { by: via }, at: now,
    })
    if (!audit.ok) throw new AttendanceRequestError("KABINET_FAILED", 500)
    const cas = await tx.esignSigner.updateMany({
      where: { id: own.signerId, envelopeId: own.envelopeId, organizationId: self.organizationId, status: { in: WAITING_SIGNER }, envelope: { status: { in: OPEN_ENVELOPE } } },
      data: { tokenHash },
    })
    if (cas.count !== 1) throw new AttendanceRequestError("KABINET_DOCUMENT_NOT_WAITING", 409)
    await tx.esignAuditEvent.create({ data: audit.record as never })
    return token
  })
  return { url: `${signingBaseUrl(req)}/sign/${opened}` }
}

/** The signed copy of the person's own part — the same «download my copy» link the signing page gives. */
export async function ownCopyLink(self: AttendanceSelf, documentId: string, now = new Date()): Promise<{ url: string }> {
  const secret = process.env.ESIGN_SECRET
  if (!secret) throw new AttendanceRequestError("KABINET_SIGNING_UNAVAILABLE", 503)
  const own = await prisma.$transaction(async (tx: Tx) => {
    await requireAttendanceSelf(tx, self)
    return ownDocument(tx, self, documentId, now)
  })
  if (own.row.state !== "signed" || !own.envelopeId || !own.signerId) throw new AttendanceRequestError("KABINET_DOCUMENT_NOT_SIGNED", 409)
  return { url: `/api/v1/sign/copy/${issueCopyToken(secret, { eid: own.envelopeId, sid: own.signerId }, now)}` }
}
