/**
 * How a document sent for signature stands, in the words of the screen.
 *
 * Pure: the list, the document's page and the tiles read one answer, and it is
 * decided here rather than in a component.
 */

export type SignDocumentStatus = "draft" | "waiting" | "signed" | "declined" | "recalled" | "expired"

/**
 *  signed · declined · expired
 *  turn          — it is this reader's own turn
 *  viewed        — opened the document, has not signed
 *  delivered     — the message reached the phone
 *  sent          — the link went out
 *  not_delivered — it did not reach anybody: the number has to be corrected
 *  waiting       — somebody before them has not signed yet
 */
export type SignerState = "signed" | "declined" | "expired" | "turn" | "viewed" | "delivered" | "sent" | "not_delivered" | "waiting"

export interface SignerFacts {
  id: string
  fullName: string
  role: string
  order: number
  status: string
  userId?: string | null
  email?: string | null
  phone?: string | null
  signedAt?: Date | null
  viewedAt?: Date | null
  declinedAt?: Date | null
  whatsappStatus?: string | null
  emailSentAt?: Date | null
}

export interface EnvelopeFacts {
  status: string
  expiresAt: Date | null
  signers: SignerFacts[]
}

export const LIST_SIGNER_SELECT = {
  id: true,
  fullName: true,
  role: true,
  order: true,
  status: true,
  userId: true,
  email: true,
  phone: true,
  signedAt: true,
  viewedAt: true,
  declinedAt: true,
  whatsappStatus: true,
  emailSentAt: true,
} as const

export function documentStatus(envelope: Pick<EnvelopeFacts, "status" | "expiresAt"> | null | undefined, now: Date): SignDocumentStatus {
  if (!envelope) return "draft"
  if (envelope.status === "completed") return "signed"
  if (envelope.status === "declined") return "declined"
  if (envelope.status === "voided") return "recalled"
  if (envelope.status === "expired") return "expired"
  return envelope.expiresAt && envelope.expiresAt <= now ? "expired" : "waiting"
}

/** Neither channel brought the link: WhatsApp refused or is not there, and no e-mail went. */
export function linkNotDelivered(signer: Pick<SignerFacts, "phone" | "email" | "whatsappStatus" | "emailSentAt">): boolean {
  if (signer.emailSentAt) return false
  return signer.whatsappStatus === "failed" || signer.whatsappStatus === "unavailable"
}

export function signerState(signer: SignerFacts, envelope: EnvelopeFacts, readerId: string | null | undefined, now: Date): SignerState {
  if (signer.status === "signed") return "signed"
  if (signer.status === "declined") return "declined"
  const status = documentStatus(envelope, now)
  if (status !== "waiting") return "expired"
  const earlier = envelope.signers.some((s) => s.role === "signer" && s.order < signer.order && s.status !== "signed")
  if (signer.status === "pending" || earlier) return "waiting"
  if (readerId && signer.userId === readerId) return "turn"
  if (signer.status === "viewed") return "viewed"
  if (linkNotDelivered(signer)) return "not_delivered"
  if (signer.whatsappStatus === "delivered" || signer.whatsappStatus === "read") return "delivered"
  return "sent"
}

export interface SignRow {
  id: string
  /** `batch` — one file sent to many, each with their own copy: the signers are counted, not listed. */
  kind: "pdf" | "contract" | "batch"
  title: string
  /** The card it belongs to, or the contract's number. */
  about: string | null
  href: string
  status: SignDocumentStatus
  signed: number
  total: number
  /** Sent — or, for a draft, made; for a finished one, signed. */
  at: string
  expiresAt: string | null
  signers: Array<{ id: string; fullName: string; state: SignerState; at: string | null }>
  /** The one thing to do from the list. `signerId` is whom it is about. */
  action: { kind: "sign" | "remind" | "fix"; signerId: string; url: string } | null
}

export function rowSigners(envelope: EnvelopeFacts, readerId: string | null | undefined, now: Date): SignRow["signers"] {
  return envelope.signers
    .filter((s) => s.role === "signer")
    .sort((a, b) => a.order - b.order)
    .map((s) => ({
      id: s.id,
      fullName: s.fullName,
      state: signerState(s, envelope, readerId, now),
      at: (s.signedAt ?? s.declinedAt ?? s.viewedAt)?.toISOString() ?? null,
    }))
}

/** My own turn first, then a number to correct, then a reminder to whoever is next. */
export function rowAction(
  signers: SignRow["signers"],
  may: { manage: boolean; url: (kind: "sign" | "remind" | "fix", signerId: string) => string },
): SignRow["action"] {
  const mine = signers.find((s) => s.state === "turn")
  if (mine) return { kind: "sign", signerId: mine.id, url: may.url("sign", mine.id) }
  if (!may.manage) return null
  const lost = signers.find((s) => s.state === "not_delivered")
  if (lost) return { kind: "fix", signerId: lost.id, url: may.url("fix", lost.id) }
  const next = signers.find((s) => s.state === "viewed" || s.state === "delivered" || s.state === "sent")
  return next ? { kind: "remind", signerId: next.id, url: may.url("remind", next.id) } : null
}
