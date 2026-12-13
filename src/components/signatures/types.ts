import type { SignerView } from "@/components/contracts/contract-signers"
import type { PageSize, SignDraft, SignPlace } from "@/lib/sign-docs/places"
import type { SignDocumentStatus, SignerState } from "@/lib/sign-docs/view"

/** A document as GET /api/v1/signatures/[id] returns it (src/lib/sign-docs/server.ts). */
export interface SignDocumentView {
  id: string
  title: string
  fileName: string
  fileSize: number
  pages: PageSize[]
  places: SignPlace[]
  draft: SignDraft
  status: SignDocumentStatus
  company: { id: string; name: string } | null
  contact: { id: string; fullName: string } | null
  deal: { id: string; name: string } | null
  createdAt: string
  updatedAt: string
  sentBy: string | null
  /** The sending «hərəyə öz nüsxəsi» this is a copy of — for who follows it. */
  batchId?: string | null
  may: { manage: boolean; edit: boolean; sign: boolean }
  envelope: null | {
    id: string
    message: string | null
    sentAt: string | null
    completedAt: string | null
    expiresAt: string | null
    signers: Array<SignerView & { declineReason: string | null; me: boolean; state: SignerState | null }>
  }
  history: Array<{ id: string; kind: string; at: string; person: string | null; by: string | null }>
}

export type Card = { kind: "company" | "contact" | "deal"; id: string; name: string }

export function cardOf(doc: Pick<SignDocumentView, "company" | "contact" | "deal">): Card | null {
  if (doc.company) return { kind: "company", id: doc.company.id, name: doc.company.name }
  if (doc.contact) return { kind: "contact", id: doc.contact.id, name: doc.contact.fullName }
  if (doc.deal) return { kind: "deal", id: doc.deal.id, name: doc.deal.name }
  return null
}
export const cardHref = (card: Card) => (card.kind === "company" ? `/companies/${card.id}` : card.kind === "contact" ? `/contacts/${card.id}` : `/deals/${card.id}`)
