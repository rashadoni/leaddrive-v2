/**
 * «Kimdən qiymət istəyək?» (docs/module-plans/procurement-merge.md, stage 1): how an asking of prices stands, how each supplier
 * stands in it and what an answer must hold. Pure: the card, the supplier's page, the routes and the reminders read it here.
 */
import type { Answers } from "@/lib/procurement/questions"
import type { AuctionForSupplier } from "@/lib/procurement/auction/rules"
import type { TenderForSupplier } from "@/lib/procurement/tender/rules"

export const INQUIRY_LANGS = ["az", "ru", "en"] as const
export type InquiryLang = (typeof INQUIRY_LANGS)[number]
export const inquiryLang = (value: unknown, otherwise: InquiryLang = "az"): InquiryLang =>
  (INQUIRY_LANGS as readonly unknown[]).includes(value) ? (value as InquiryLang) : otherwise

export const TOKEN_SHAPE = /^[0-9a-f]{64}$/
export const supplierOfferPath = (token: string) => `/supplier/offer/${token}`
export const OFFER_CURRENCIES = ["AZN", "USD", "EUR", "TRY", "RUB"] as const
export const MAX_SUPPLIERS = 30
export const MAX_FILES = 5
export const FILE_MAX_BYTES = 9 * 1024 * 1024

export type InquiryState = "open" | "ended" | "closed" | "cancelled"
export function inquiryState(inquiry: { status: string; dueAt: Date | string }, now: Date): InquiryState {
  if (inquiry.status === "closed" || inquiry.status === "cancelled") return inquiry.status
  return new Date(inquiry.dueAt).getTime() <= now.getTime() ? "ended" : "open"
}

/** `by_hand` — no letter went out: a person sends the link. */
export type InviteState = "answered" | "declined" | "opened" | "sent" | "mail_failed" | "by_hand"
type Moment = Date | string | null
export function inviteState(invite: { answeredAt: Moment; declinedAt: Moment; openedAt: Moment; emailedAt: Moment; emailFailedAt: Moment }): InviteState {
  if (invite.answeredAt) return "answered"
  if (invite.declinedAt) return "declined"
  if (invite.openedAt) return "opened"
  if (invite.emailedAt) return "sent"
  return invite.emailFailedAt ? "mail_failed" : "by_hand"
}

const HOUR = 3_600_000
/**
 * A silent supplier is written to twice at most: when half of the time is gone, and a day before the end. Nobody is reminded
 * within twenty hours of the last letter, nor in the last two hours — by then a letter only annoys.
 */
export function reminderDue(
  invite: { answeredAt: Date | null; declinedAt: Date | null; emailedAt: Date | null; remindedAt: Date | null; reminders: number },
  inquiry: { status: string; dueAt: Date },
  now: Date,
): boolean {
  if (inquiry.status !== "open" || invite.answeredAt || invite.declinedAt || !invite.emailedAt || invite.reminders >= 2) return false
  const left = inquiry.dueAt.getTime() - now.getTime()
  if (left < 2 * HOUR) return false
  const last = (invite.remindedAt ?? invite.emailedAt).getTime()
  if (now.getTime() - last < 20 * HOUR) return false
  const middle = invite.emailedAt.getTime() + (inquiry.dueAt.getTime() - invite.emailedAt.getTime()) / 2
  return left <= 24 * HOUR || (invite.reminders === 0 && now.getTime() >= middle)
}

export interface Offer {
  contactName: string | null
  currency: string
  leadTimeDays: number | null
  validUntil: string | null
  terms: string | null
  note: string | null
  items: { requestItemId: string; quantity: number; unitPrice: number; note: string | null }[]
  /** What the tender asked besides the price, by the question's id (lib/procurement/questions.ts). */
  answers?: Answers
}
export type OfferProblem = "ANSWER" | "NO_PRICE" | "PRICE" | "QUANTITY" | "CURRENCY" | "LEAD" | "VALID" | "LINE"
export type OfferRead = { ok: true; offer: Offer } | { ok: false; code: OfferProblem; itemId?: string }

const words = (value: unknown, max: number) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null)
/** «1 200,50», «1.200,50», «1200.5»: how people write a price. Not a number — null. */
export function typedPrice(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (typeof value !== "string") return null
  let text = value.replace(/[\s\u00a0\u202f]/g, "")
  if (!/^\d[\d.,]*$/.test(text)) return null
  const comma = text.lastIndexOf(","), dot = text.lastIndexOf(".")
  if (comma >= 0 && dot >= 0) text = comma > dot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "")
  else if (comma >= 0) text = text.replace(",", ".")
  return /^\d+(\.\d*)?$/.test(text) ? Number(text) : null
}

/** What the supplier wrote, against the lines they were asked about. A line without a price is «we do not have it». */
export function readOffer(body: unknown, lines: readonly { id: string; quantity: number }[], today: string): OfferRead {
  const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>
  const currency = input.currency === undefined ? "AZN" : input.currency
  if (!(OFFER_CURRENCIES as readonly unknown[]).includes(currency)) return { ok: false, code: "CURRENCY" }
  const asked = new Map(lines.map((line) => [line.id, line]))
  const seen = new Set<string>()
  const items: Offer["items"] = []
  for (const raw of Array.isArray(input.items) ? input.items.slice(0, 200) : []) {
    const row = (raw ?? {}) as Record<string, unknown>
    const id = String(row.requestItemId ?? "")
    const line = asked.get(id)
    if (!line || seen.has(id)) return { ok: false, code: "LINE", itemId: id }
    seen.add(id)
    if (row.unitPrice === null || row.unitPrice === undefined || row.unitPrice === "") continue
    const unitPrice = typedPrice(row.unitPrice)
    if (unitPrice === null || unitPrice <= 0 || unitPrice > 1e12) return { ok: false, code: "PRICE", itemId: id }
    const quantity = row.quantity === undefined || row.quantity === null || row.quantity === "" ? line.quantity : typedPrice(row.quantity)
    if (quantity === null || quantity <= 0 || quantity > 1e9) return { ok: false, code: "QUANTITY", itemId: id }
    items.push({ requestItemId: id, quantity, unitPrice: Math.round(unitPrice * 10_000) / 10_000, note: words(row.note, 500) })
  }
  if (items.length === 0) return { ok: false, code: "NO_PRICE" }
  const lead = input.leadTimeDays === undefined || input.leadTimeDays === null || input.leadTimeDays === "" ? null : Number(input.leadTimeDays)
  if (lead !== null && (!Number.isInteger(lead) || lead < 0 || lead > 3650)) return { ok: false, code: "LEAD" }
  const validUntil = words(input.validUntil, 10)
  if (validUntil && (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil) || Number.isNaN(Date.parse(validUntil)) || validUntil < today)) return { ok: false, code: "VALID" }
  return { ok: true, offer: { contactName: words(input.contactName, 120), currency: currency as string, leadTimeDays: lead, validUntil, terms: words(input.terms, 1000), note: words(input.note, 1000), items } }
}

/** What the page of the supplier is told. Nothing of the company beyond what it asks for: no deal, no customer, no other supplier. */
export interface SupplierOfferView {
  state: InquiryState
  number: string
  buyer: { name: string; phone: string | null; email: string | null; person: string | null }
  supplier: string
  lang: InquiryLang
  message: string | null
  dueAt: string
  neededBy: string | null
  today: string
  currency: string
  items: { id: string; name: string; quantity: number; unit: string | null; note: string | null }[]
  files: { id: string; name: string; size: number }[]
  ownFiles: { id: string; name: string; size: number }[]
  answer: (Omit<Offer, "contactName"> & { contactName: string | null; at: string }) | null
  declined: { at: string; reason: string | null } | null
  /** An order was made from this answer: it can no longer be changed here. */
  ordered: boolean
  /** The asking is a sealed tender (lib/procurement/tender). */
  auction?: AuctionForSupplier
  tender?: TenderForSupplier
}

/** What the card of the request shows of one asking. `link` only to whoever may send it. */
export interface InquiryCard {
  id: string
  state: InquiryState
  dueAt: string
  message: string | null
  lang: InquiryLang
  createdAt: string
  createdBy: string | null
  invites: {
    id: string
    supplier: { id: string; name: string }
    state: InviteState
    email: string | null
    phone: string | null
    link: string | null
    openedAt: string | null
    answeredAt: string | null
    declinedAt: string | null
    declineReason: string | null
    contactName: string | null
    remindedAt: string | null
    files: { id: string; name: string; size: number }[]
  }[]
}
