/**
 * The deadlines a contract has by itself — «из договора» on «Сроки и обязательства» (owner 2026-12-05, mock
 * «Договоры: четыре экрана», «Давай»).
 *
 * Until now a deadline existed only once somebody typed it on a contract's card, so the page of a company with ten
 * contracts in force read «Открытых сроков нет». Three dates are already written down and need no typing:
 *   - `end`     — the last day of a contract in force that does not renew by itself;
 *   - `notice`  — the last day to object to a contract that does (`noticeDeadline`), until somebody decides
 *                 («Пусть продлевается» for this term, or «Не продлевать»);
 *   - `invoice` — the day an invoice of a contract is due, while the client still owes on it.
 *
 * Nothing is stored: each row is read from the contract or the invoice, so it appears and disappears with them —
 * a renewed, terminated or expired contract, a paid or cancelled invoice has no row. The reminders about a
 * contract's end and about invoices exist already (upsertRenewalAlerts, the invoice chain); this is only the list.
 */
import { autoRenewView, utcDay, type AutoRenewContract } from "@/lib/clm/contract-auto-renewal"
import { NON_COUNTING_INVOICE_STATUSES } from "@/lib/clm/contract-money"

/** How far ahead a contract's own dates are listed: a contract ending in a year is not today's business. */
export const AUTO_DEADLINE_HORIZON_DAYS = 90
const DAY_MS = 86_400_000
const IN_FORCE = ["active", "renewing"]

export type AutoDeadlineKind = "end" | "notice" | "invoice"

type Day = Date | string | null | undefined
const asDay = (value: Day): Date | null => {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? utcDay(date) : null
}

export type ContractOwnDeadline =
  | { kind: "end"; date: Date }
  /** `end` — the contract's last day; `nextEnd` — the last day of the term it renews for, if nobody objects. */
  | { kind: "notice"; date: Date; end: Date; nextEnd: Date; months: number }

/**
 * The one date a contract in force puts on the list today, or none: a contract that renews by itself has the last
 * day to object (while that day has not passed and nobody has decided for this term), any other has its end. A
 * contract with a termination day is already decided; a closed one has no dates.
 */
export function contractOwnDeadline(contract: AutoRenewContract, now: Date = new Date()): ContractOwnDeadline | null {
  if (!IN_FORCE.includes(contract.status)) return null
  if (asDay(contract.terminationDate)) return null
  const end = asDay(contract.endDate)
  if (!end) return null
  const today = utcDay(now).getTime()
  const view = autoRenewView(contract, now)
  if (view.state === "on") {
    const kept = asDay(contract.autoRenewKeptFor)
    if (kept && kept.getTime() === end.getTime()) return null
    if (view.daysToDeadline < 0 || view.daysToDeadline > AUTO_DEADLINE_HORIZON_DAYS) return null
    return { kind: "notice", date: view.deadline, end, nextEnd: view.nextEnd, months: view.months }
  }
  const days = Math.round((end.getTime() - today) / DAY_MS)
  return days <= AUTO_DEADLINE_HORIZON_DAYS ? { kind: "end", date: end } : null
}

export interface OwedInvoice {
  status: string
  balanceDue: unknown
  dueDate: Day
}

/** The statuses of an invoice the client owes nothing on: not sent yet, paid, or called off. */
export const NOT_OWED_INVOICE_STATUSES: readonly string[] = [...NON_COUNTING_INVOICE_STATUSES, "draft", "paid"]

/** The day an invoice puts on the list: its due day while the client owes on it and the day is within the horizon. */
export function invoiceDeadline(invoice: OwedInvoice, now: Date = new Date()): Date | null {
  if (NOT_OWED_INVOICE_STATUSES.includes(invoice.status)) return null
  if (!(Number(invoice.balanceDue) > 0)) return null
  const due = asDay(invoice.dueDate)
  if (!due) return null
  const days = Math.round((due.getTime() - utcDay(now).getTime()) / DAY_MS)
  return days <= AUTO_DEADLINE_HORIZON_DAYS ? due : null
}

/** A row of «из договора», as the page gets it. */
export interface AutoDeadlineRow {
  /** `end:<contractId>`, `notice:<contractId>`, `invoice:<invoiceId>` — stable while the row lives. */
  id: string
  kind: AutoDeadlineKind
  contractId: string
  contractNumber: string | null
  contractTitle: string | null
  counterpartyName: string | null
  dueAt: string
  /** The contract's author watches its own dates, as its renewal reminders go to them. */
  ownerUserId: string | null
  ownerName: string | null
  /** An invoice is the client's to pay; the contract's term is ours to decide. */
  party: "ours" | "counterparty"
  /** The contract is in force: a letter to the client can be written from its card. */
  contractInForce: boolean
  invoice?: { id: string; number: string; amount: number; currency: string }
  renewal?: { end: string; nextEnd: string; months: number }
}

/** A contract a deadline may be added to from the page's own form. */
export interface DeadlineContractOption {
  id: string
  contractNumber: string | null
  title: string | null
  counterpartyName: string | null
}

/** Closed for good: nobody adds a deadline to such a contract. */
export const NO_NEW_DEADLINE_STATUSES = ["cancelled", "rejected", "expired", "terminated", "renewed"] as const
