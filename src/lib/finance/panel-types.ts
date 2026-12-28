/** What the «Finance» panel shows (lib/finance/panel.ts). Sums are in the currency's own units, as the overview's. */
import type { MonthState } from "@/lib/finance/vat/types"
import type { BooksDebt } from "@/lib/invoices/books-link"

export interface Sum { currency: string; amount: number }

/**
 * What waits for a person today: one row a kind, however many of them there are — the list itself is in its section
 * (owner 2026-12-21: «завтра список длинный — что будет?»).
 */
export type TodoItem =
  /** The bank's movements nobody has answered; `sure` — those the CRM found the payment for. */
  | { kind: "bank"; count: number; sure: number }
  /** `count` — customers, not invoices; `top` — who owes the most of it. */
  | { kind: "late"; count: number; sums: Sum[]; top: string | null }
  /** Due within a week; `late` of them are past their day. */
  | { kind: "pay"; count: number; late: number; sums: Sum[]; top: string | null }
  | { kind: "agree"; count: number; sums: Sum[]; top: string | null }
  /** Payments customers made here, for invoices whose debt is kept in the books: they are to be taken there. */
  | { kind: "take"; count: number; sums: Sum[]; top: string | null; /** The list opens on the year the oldest of them is of. */ year: string }
  | { kind: "vat"; count: number; month: string; days: number }

export interface PanelFigures {
  currency: string
  /** In the bank and in the cash desk; null — no statement was uploaded and nobody counted the desk. */
  cash: number | null
  owed: { total: number; late: number }
  owe: { total: number; late: number }
}

export interface FinancePanel {
  today: string
  currency: string
  figures: PanelFigures
  /** Money and debts in the other currencies: said beside, never added. */
  others: PanelFigures[]
  /** Money of this currency set aside on «Ayrılmış pul», and what is left free; null — nothing is, or the money is not known. */
  free: { setAside: number; left: number } | null
  /** The newest statement's day; accounts no statement speaks for; is the cash desk in the sum. */
  statement: { on: string | null; unknown: number; desk: boolean }
  todo: TodoItem[]
  /**
   * What «Бухгалтерия» has that is in no figure here: the bank's lines to be answered there, and the debts by delivery
   * notes that have no bill or invoice in «Finance»; null — the company keeps no books in the program.
   */
  books: { waiting: number; owe: BooksDebt; owed: BooksDebt } | null
  tiles: {
    receivables: { open: number }
    recurring: { count: number }
    payables: { open: number }
    monthly: { count: number }
    bank: { accounts: number; desk: boolean }
    funds: { count: number; sums: Sum[] }
    eqaime: { count: number; unchecked: number; readAt: string | null }
    /** Null — the tab is not on for this organization. */
    vat: { month: string | null; sum: number; state: MonthState | null; questions: number; due: string | null; setUp: boolean } | null
  }
  /** Nothing of money was ever entered here: the screen says where to begin. */
  empty: boolean
}
