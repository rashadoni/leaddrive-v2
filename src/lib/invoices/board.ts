/**
 * «Счета» — the rules of the screen (owner 2026-12-27, docs/mockups/invoices — «Давай, строй»): in which group an invoice
 * stands, how late it is, and what the customers owe. Pure functions over rows the store reads, so the list, the figures
 * above it, the customers and the Excel file cannot say different things. What counts as owed is the rule of the finance
 * screens (src/lib/finance/open-items.ts): the status decides, a due day itself is in time, currencies are never added.
 */
import { cents, daysOverdue, OPEN_INVOICE_STATUSES } from "@/lib/finance/open-items"
import type { AnswerKind } from "@/lib/invoices/answers"

export const BOARD_GROUPS = ["late", "wait", "draft", "paid", "off"] as const
export type BoardGroup = (typeof BOARD_GROUPS)[number]
/** Not yet due · 1–30 days late · 31–60 · more. */
export type AgeBucket = 0 | 1 | 2 | 3

export interface BoardRow {
  id: string
  number: string
  title: string
  status: string
  group: BoardGroup
  /** Whole days past the due day; negative — so many days left; null — no due day. */
  late: number | null
  age: AgeBucket
  customer: { key: string; companyId: string | null; name: string | null; person: string | null; phone: string | null; email: string | null }
  currency: string
  total: number
  paid: number
  balance: number
  dueDate: string | null
  issueDate: string | null
  sentAt: string | null
  viewedAt: string | null
  /** The language of the document — the one its customer reads. */
  language: string
  /** Made by a schedule. */
  recurring: boolean
  reminded: { at: string; channel: string; /** WhatsApp said it was read. */ read?: boolean; /** The customer wrote after it. */ answered?: string } | null
  payment: { at: string; method: string } | null
  /** What the customer said on the page of the invoice and is still to be acted on (answers.ts). */
  said: { kind: AnswerKind; day: string | null; /** The promised day is behind. */ passed: boolean } | null
}

export function groupOf(status: string, balance: number, lateDays: number): BoardGroup {
  if (status === "draft") return "draft"
  if (status === "paid") return "paid"
  if (!OPEN_INVOICE_STATUSES.includes(status)) return "off"
  return lateDays > 0 && balance > 0 ? "late" : "wait"
}

export const ageOf = (lateDays: number): AgeBucket => (lateDays <= 0 ? 0 : lateDays <= 30 ? 1 : lateDays <= 60 ? 2 : 3)

const DAY_MS = 86_400_000
/** Days past the due day, negative while there is time; null — no due day. `today` — the organization's own day. */
export function lateBy(dueDate: Date | null, today: Date): number | null {
  if (!dueDate) return null
  const past = daysOverdue(dueDate, today)
  if (past > 0) return past
  return Math.round((today.getTime() - Date.UTC(dueDate.getUTCFullYear(), dueDate.getUTCMonth(), dueDate.getUTCDate())) / DAY_MS)
}

export interface CurrencyDebt { currency: string; total: number; count: number; late: number; lateCount: number; ages: [number, number, number, number] }

type Owed = Pick<BoardRow, "group" | "balance" | "currency" | "age">
const isOwed = (row: Pick<BoardRow, "group">) => row.group === "late" || row.group === "wait"

/** What is owed, one entry a currency: the organization's own first, then the one with the most invoices. */
export function debtByCurrency(rows: readonly Owed[], own: string): CurrencyDebt[] {
  const by = new Map<string, CurrencyDebt>()
  for (const row of rows) {
    if (!isOwed(row)) continue
    const debt = by.get(row.currency) ?? { currency: row.currency, total: 0, count: 0, late: 0, lateCount: 0, ages: [0, 0, 0, 0] }
    debt.total = cents(debt.total + row.balance)
    debt.count += 1
    debt.ages[row.age] = cents(debt.ages[row.age] + row.balance)
    if (row.group === "late") { debt.late = cents(debt.late + row.balance); debt.lateCount += 1 }
    by.set(row.currency, debt)
  }
  return [...by.values()].sort((a, b) => Number(b.currency === own) - Number(a.currency === own) || b.count - a.count || a.currency.localeCompare(b.currency))
}

/** Sums of a group's heading: what is left of the unpaid, the whole of the others; the largest first. */
export function groupSums(rows: readonly Pick<BoardRow, "group" | "balance" | "total" | "currency">[]): { currency: string; amount: number }[] {
  const by = new Map<string, number>()
  for (const row of rows) by.set(row.currency, cents((by.get(row.currency) ?? 0) + (isOwed(row) ? row.balance : row.total)))
  return [...by].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => b.amount - a.amount)
}

export interface CustomerDebt {
  key: string
  customer: BoardRow["customer"]
  debts: CurrencyDebt[]
  count: number
  /** Of the oldest: days late, or — negative — days left; null when none has a due day. */
  worst: number | null
  invoices: BoardRow[]
}

/** Who owes, the longest late first. */
export function debtByCustomer(rows: readonly BoardRow[], own: string): CustomerDebt[] {
  const by = new Map<string, BoardRow[]>()
  for (const row of rows) if (isOwed(row)) by.set(row.customer.key, [...(by.get(row.customer.key) ?? []), row])
  return [...by].map(([key, invoices]) => {
    const days = invoices.map((row) => row.late).filter((late): late is number => late !== null)
    return {
      key, customer: invoices.find((row) => row.customer.phone || row.customer.email)?.customer ?? invoices[0].customer,
      debts: debtByCurrency(invoices, own), count: invoices.length, worst: days.length ? Math.max(...days) : null,
      invoices: [...invoices].sort(byUrgency),
    }
  }).sort((a, b) => (b.worst ?? -Infinity) - (a.worst ?? -Infinity) || (a.customer.name ?? "").localeCompare(b.customer.name ?? ""))
}

/** The order inside a group: the longest late, then the nearest due; an invoice without a day last. */
export function byUrgency(a: Pick<BoardRow, "late" | "number">, b: Pick<BoardRow, "late" | "number">): number {
  return (b.late ?? -Infinity) - (a.late ?? -Infinity) || a.number.localeCompare(b.number)
}
