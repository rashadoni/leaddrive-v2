/**
 * «Hər ay» (owner 2026-12-28, docs/mockups/invoice-monthly — «Давай, строй»): the invoices that write themselves — by a
 * schedule of their own or by a contract — as the screens draw them. What is read from the database — monthly-store.ts.
 * Pure: a screen imports it.
 */
import type { BoardGroup } from "@/lib/invoices/board"
import type { InvoiceSeller } from "@/lib/invoices/screen-data"

/** Where the invoices come from: «r-<schedule>» or «c-<contract>» in the address of the card. */
export type MonthlyKind = "schedule" | "contract"
export const cardHref = (row: { kind: MonthlyKind; id: string }) => `/invoices/recurring/${row.kind === "contract" ? `c-${row.id}` : row.id}`

export interface LastInvoice { id: string; number: string; day: string; group: BoardGroup; /** Days past its due day. */ late: number }

export interface MonthlyRow {
  kind: MonthlyKind
  id: string
  customer: string | null
  /** The service, and the contract's number for a contract. */
  what: string
  contract: string | null
  currency: string
  /** What the nearest invoice comes to. */
  amount: number
  frequency: string
  intervalCount: number
  /** «over» — it has made its last invoice. */
  state: "runs" | "stopped" | "over"
  next: string | null
  sends: boolean
  /** A new price written down for a day ahead. */
  change: { from: string; amount: number; toldAt: string | null } | null
  /** The nearest day it passes over, when that day is still ahead. */
  skipped: string | null
  last: LastInvoice | null
  /** Where the customer can be written to; null — nowhere. */
  email: string | null
  /** Its days in the month the band shows, the made ones too. */
  days: string[]
}

export interface MonthDay { day: string; amount: number; count: number; made: number }
export interface MonthSum { currency: string; total: number; count: number; made: number; days: MonthDay[] }
export interface MonthlyAnswer {
  /** «2027-01»: the month the band is about — this one while something is still ahead in it, else the next with an invoice. */
  month: string
  today: string
  sums: MonthSum[]
  rows: MonthlyRow[]
  /** The months a new price may start from, their first days. */
  priceMonths: string[]
  /** Who the letter about a new price is from, and its language. */
  letter: { company: string; language: string }
}

export interface DayBar { from: string; to: string; amount: number; count: number; made: number }

const BARS_MAX = 6
const RANGES = [[1, 7], [8, 14], [15, 21], [22, 31]] as const

/** The columns of the band: a column a day while there are few, else by weeks of the month. */
export function barsOf(days: readonly MonthDay[]): DayBar[] {
  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day))
  if (sorted.length <= BARS_MAX) return sorted.map((one) => ({ from: one.day, to: one.day, amount: one.amount, count: one.count, made: one.made }))
  return RANGES.flatMap(([first, last]) => {
    const inside = sorted.filter((one) => { const at = Number(one.day.slice(8)); return at >= first && at <= last })
    if (inside.length === 0) return []
    const add = (of: (one: MonthDay) => number) => Math.round(inside.reduce((sum, one) => sum + of(one), 0) * 100) / 100
    return [{ from: inside[0].day, to: inside.at(-1)!.day, amount: add((one) => one.amount), count: add((one) => one.count), made: add((one) => one.made) }]
  })
}

/** One tile of the card: an invoice that was, a day passed over, a day nothing was made on, or an invoice ahead. */
export interface MonthTile {
  day: string
  state: "paid" | "late" | "wait" | "draft" | "off" | "skipped" | "none" | "coming" | "passes"
  amount: number
  late: number
  invoice: { id: string; number: string; dueDate: string | null; paidAt: string | null } | null
}

export interface SheetLineOf { name: string; description: string | null; quantity: number; unitPrice: number; discount: number; total: number }

export interface MonthlyCard extends MonthlyRow {
  title: string
  tiles: MonthTile[]
  /** What came for its last invoices, twelve at most. */
  received: { count: number; amount: number; paid: number; late: number }
  dueDays: number
  endDate: string | null
  maxOccurrences: number | null
  totalGenerated: number
  /** The company's own address, offered when the schedule has none. */
  companyEmail: string | null
  recipientEmail: string | null
  priceMonths: string[]
  /** There is an invoice after the nearest one: it can be passed over. */
  canSkip: boolean
  sheet: { language: string; day: string; dueDate: string; lines: SheetLineOf[]; subtotal: number; discount: number; vat: number | null; tax: number; total: number; notes: string | null; terms: string | null } | null
  seller: InvoiceSeller
}

/** Month by month a schedule of months is named by its month, any other by its day. */
export const byMonth = (row: { frequency: string }) => row.frequency === "monthly" || row.frequency === "quarterly" || row.frequency === "yearly"
