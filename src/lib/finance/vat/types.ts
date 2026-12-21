/** Shared by the «ƏDV» screen and its routes. Money is whole qəpik. */
import type { VatIssue, VatLines } from "@/lib/finance/vat-declaration"

/** The organization's own switch, in the superadmin's module card. Off for everyone until the figures match a sent declaration. */
export const VAT_FEATURE = "vat_declaration"

export type ReceiptAnswer = "sale_net" | "sale_gross" | "not_sale"
export const SPECIAL_CASES = ["import", "exempt", "zero_rated", "nonresident", "private_use"] as const
export type MonthState = "sent" | "moved" | "running" | "questions" | "blocked" | "ready"

export type VatQuestion =
  | { kind: "payment"; id: string; day: string; vat: number; name: string | null; label: string | null; likely: { id: string; serial: string; name: string; sure: boolean } | null }
  | { kind: "awaiting"; id: string; serial: string; name: string; vat: number }
  | { kind: "receipt"; id: string; day: string; name: string | null; amount: number; mode: "net" | "gross"; label: string | null; source: "invoice" | "bank" }
  | { kind: "special"; id: string }

export interface VatPurchaseRow {
  id: string; serial: string; day: string; name: string
  vat: number; before: number; offset: number; restored: number; left: number
  state: "full" | "part" | "unpaid" | "awaiting" | "void"
  later: boolean
  payments: { id: string; day: string; vat: number }[]
}
export interface VatReceiptRow {
  id: string; day: string; name: string; amount: number; net: number | null; advance: number; foreign: boolean
  mode: "net" | "gross"; source: "invoice" | "bank"; label: string
}

export interface VatSaid { id: string; day: string; name: string; amount: number; answer: "not_sale" | "not_vat" | "accepted" }

export interface VatMonthView {
  month: string
  state: MonthState
  due: string
  ready: boolean
  /** The first earlier month not sent yet: this one stands on it. */
  earlierOpen: string | null
  lines: VatLines
  declared: { lines: VatLines; registrationNo: string | null; sentAt: string; corrections: number } | null
  questions: VatQuestion[]
  blockers: (VatIssue & { serial: string | null })[]
  purchases: VatPurchaseRow[]
  receipts: VatReceiptRow[]
  answers: { refType: string; refId: string; answer: string }[]
  /** Answers that took something off the screen, so that they can be taken back. */
  said: VatSaid[]
}

export interface VatView {
  today: string
  companies: { voen: string; name: string; count: number; readAt: string | null }[]
  profile: { ownVoen: string; ownName: string; startMonth: string; openingDebt: number; locked: boolean } | null
  months: { month: string; sum: number; state: MonthState; questions: number }[]
  month: VatMonthView | null
}
