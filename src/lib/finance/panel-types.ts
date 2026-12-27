/** What the «Finance» panel shows (lib/finance/panel.ts). Sums are in the currency's own units, as the overview's. */
import type { MonthState, VatQuestion } from "@/lib/finance/vat/types"

export type AttentionKind = "late" | "pay" | "vat" | "bank"

export type AttentionRow =
  | { kind: "late"; id: string; number: string; name: string; amount: number; currency: string; days: number }
  | { kind: "pay"; id: string; number: string; name: string; amount: number; currency: string; due: string; days: number }
  | { kind: "vat"; id: string; month: string; days: number; question: VatQuestion }
  | { kind: "bank"; id: string; name: string; purpose: string; amount: number; currency: string; direction: "in" | "out"; sure: boolean }

export interface AttentionGroup {
  kind: AttentionKind
  /** Everything of this kind that waits, not only the rows sent. */
  count: number
  /** The most urgent of them, never more than `ATTENTION_ROWS`: the whole list lives in its own section. */
  rows: AttentionRow[]
  /** What can be settled at one press: the bank lines the CRM is sure of, the VAT payments that name their invoice. */
  sure: string[]
}

export const ATTENTION_ROWS = 6

export interface FinancePanel {
  today: string
  currency: string
  currencies: string[]
  cash: { amount: number | null; on: string | null; unknown: number } | null
  receivables: { total: number; overdueTotal: number; overdueCount: number }
  payables: { total: number; overdueTotal: number; overdueCount: number; dueSoon: number }
  attention: AttentionGroup[]
  tiles: {
    bank: { waiting: number; accounts: number }
    payments: { thisMonth: number }
    funds: { count: number; total: number }
    eqaime: { count: number; readAt: string | null }
    /** «Мы платим»: how many wait for a consent, and how many repeat every month. */
    pay: { toAgree: number; monthly: number }
    recurring: { count: number }
    /** Null — the tab is not on for this organization. */
    vat: { month: string | null; sum: number; state: MonthState | null; questions: number; due: string | null; setUp: boolean } | null
  }
}
