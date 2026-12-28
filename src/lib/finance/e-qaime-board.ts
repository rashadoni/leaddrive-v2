/**
 * «E-qaimə» — the rules of the screen (owner 2026-12-28, docs/mockups/e-qaime — «Давай, строй»): the invoices stand by
 * what there is to do with them, not in one table of nine columns. Pure functions over what the store reads, so the list,
 * the band above it and the card cannot say different things.
 *
 *  - Incoming: `answer` — the portal waits for our «approve» or «refuse»; `pay` — a purchase that stands in no list of
 *    payments yet; `done` — written, paid, taken to the warehouse, or nothing to pay (a return, an advance, «not needed»).
 *  - Outgoing: `refused` — the customer refused it, so the sale does not count on the portal; `sent` — not answered yet;
 *    `agreed`.
 *  - `off` — cancelled: in no sum.
 */
import { DEAD_E_QAIME_STATUSES, WAITING_E_QAIME_STATUSES, billRefusalOf, sideOf, type AnalysisInvoice } from "@/lib/finance/e-qaime-analysis"

export const INBOX_GROUPS = ["answer", "pay", "done", "off"] as const
export const OUTBOX_GROUPS = ["refused", "sent", "agreed", "off"] as const
export type EQaimeGroup = (typeof INBOX_GROUPS)[number] | (typeof OUTBOX_GROUPS)[number]
/** Read from the oldest: the longest waiting first. The rest — the newest first. */
const OLDEST_FIRST: readonly EQaimeGroup[] = ["answer", "pay", "refused", "sent"]
/** This month's view keeps in sight what is still to be done from earlier: an unpaid purchase and a refused sale so many days. */
export const STILL_OPEN_DAYS = 30

export function eQaimeGroup(invoice: { direction: string; kind: string | null; status: string; written: boolean }): EQaimeGroup {
  const dead = DEAD_E_QAIME_STATUSES.includes(invoice.status)
  const waits = WAITING_E_QAIME_STATUSES.includes(invoice.status)
  if (invoice.direction === "outbox") return invoice.status === "rejected" ? "refused" : dead ? "off" : waits ? "sent" : "agreed"
  if (dead) return "off"
  if (waits) return "answer"
  return invoice.written || billRefusalOf(invoice) !== null ? "done" : "pay"
}

export const isLive = (group: EQaimeGroup): boolean => group !== "off" && group !== "refused"

export function byGroup<Row extends { group: EQaimeGroup; day: string; number: string }>(rows: readonly Row[], group: EQaimeGroup): Row[] {
  const sign = OLDEST_FIRST.includes(group) ? 1 : -1
  return rows.filter((row) => row.group === group).sort((a, b) => sign * (a.day.localeCompare(b.day) || a.number.localeCompare(b.number)))
}

export interface MonthSide { count: number; sum: number; vat: number }
/** What the month brought and what went out, with the tax: the same invoices as in «Alış və satış», where the sums are without it. */
export function monthSides(invoices: readonly Pick<AnalysisInvoice, "direction" | "kind" | "status" | "net" | "vat">[]): { bought: MonthSide; sold: MonthSide } {
  const sides = { bought: { count: 0, sum: 0, vat: 0 }, sold: { count: 0, sum: 0, vat: 0 } }
  for (const invoice of invoices) {
    const place = DEAD_E_QAIME_STATUSES.includes(invoice.status) ? null : sideOf(invoice)
    if (!place) continue
    const side = sides[place.side]
    side.count += 1
    side.vat += Number(invoice.vat) * place.sign
    side.sum += (Number(invoice.net) + Number(invoice.vat)) * place.sign
  }
  const cents = (side: MonthSide): MonthSide => ({ count: side.count, sum: Math.round(side.sum * 100) / 100, vat: Math.round(side.vat * 100) / 100 })
  return { bought: cents(sides.bought), sold: cents(sides.sold) }
}

const DAY_MS = 86_400_000
/** Whole days between two calendar days. */
export const daysSince = (day: string, today: string): number => Math.max(0, Math.round((Date.parse(today) - Date.parse(day)) / DAY_MS))

export interface MaybeBill { id: string; number: string; title: string; day: string; vendorId: string | null; vendorName: string; total: number }
/** A bill entered by hand that may be this very purchase: the same supplier, the same sum, within 45 days. */
export const SIMILAR_DAYS = 45
export function similarBill(invoice: { party: { name: string; companyId: string | null }; total: number; day: string }, bills: readonly MaybeBill[]): MaybeBill | null {
  const name = (text: string) => text.trim().toLocaleLowerCase("az")
  return bills.find((bill) => Math.abs(bill.total - invoice.total) < 0.005 && Math.abs(Date.parse(bill.day) - Date.parse(invoice.day)) <= SIMILAR_DAYS * DAY_MS
    && ((!!bill.vendorId && bill.vendorId === invoice.party.companyId) || name(bill.vendorName) === name(invoice.party.name))) ?? null
}
