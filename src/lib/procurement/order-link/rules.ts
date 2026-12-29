/** What a supplier reads and says at the page of an order (`/supplier/order/<token>`). Shared by the page, its route and the store. */
import { CLOSED_STATUSES, type PurchaseOrderStatus } from "@/lib/procurement/order-status"
import type { InquiryLang } from "@/lib/procurement/inquiry/rules"

export const SUPPLIER_ANSWERS = ["confirmed", "other_day", "refused"] as const
export type SupplierAnswer = (typeof SUPPLIER_ANSWERS)[number]

export interface SupplierOrderView {
  /** `cancelled` and `received` are read, no longer answered. */
  state: "open" | "received" | "cancelled"
  number: string
  buyer: { name: string; phone: string | null; email: string | null; person: string | null; address: string | null }
  supplier: string
  lang: InquiryLang
  note: string | null
  /** The day the buyer expects; the day the supplier asked for instead. */
  day: string | null
  today: string
  currency: string
  total: number
  items: { id: string; name: string; unit: string | null; quantity: number; price: number; total: number; received: number }[]
  answer: { what: SupplierAnswer; at: string; day: string | null; contact: string | null; note: string | null } | null
  shippedAt: string | null
  files: { id: string; name: string; size: number }[]
}

export type OrderWord = { action: "confirm" | "other_day" | "refuse" | "ship"; day: string | null; contact: string | null; note: string | null }
export type OrderWordProblem = "BAD_REQUEST" | "DAY" | "REASON"
const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) || null : null)

export function readOrderWord(body: unknown, today: string): { ok: true; word: OrderWord } | { ok: false; code: OrderWordProblem } {
  const said = (body && typeof body === "object" ? body : {}) as Record<string, unknown>
  const action = said.action
  if (action !== "confirm" && action !== "other_day" && action !== "refuse" && action !== "ship") return { ok: false, code: "BAD_REQUEST" }
  const note = text(said.note, 500), contact = text(said.contact, 120)
  const day = typeof said.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(said.day) && !Number.isNaN(Date.parse(`${said.day}T00:00:00Z`)) ? said.day : null
  // A day already behind or years ahead is a slip of the finger.
  if (action === "other_day" && (!day || day < today || Date.parse(day) - Date.parse(today) > 730 * 86_400_000)) return { ok: false, code: "DAY" }
  if (action === "refuse" && !note) return { ok: false, code: "REASON" }
  return { ok: true, word: { action, day: action === "other_day" ? day : null, contact, note } }
}

export const orderPageState = (status: string): SupplierOrderView["state"] | null =>
  status === "cancelled" ? "cancelled" : status === "received" ? "received" : ["draft", "pending_approval", "rejected"].includes(status) ? null : "open"
export const stillOpen = (status: string) => orderPageState(status) === "open" && !CLOSED_STATUSES.includes(status as PurchaseOrderStatus)
