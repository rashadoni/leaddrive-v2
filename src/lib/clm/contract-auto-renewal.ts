/**
 * Auto-renewal of a contract (owner 2026-12-01, mock «Автопродление», «Давай»).
 *
 * «The contract renews for a year unless a party objects thirty days before
 * its end» is an everyday clause in local contracts. Until now such a contract
 * became «Истёк» on its end date: the reminders stopped, the money block
 * answered «nothing left to invoice», and the list counted it as lost.
 *
 *  - The setting is the contract's own clause, written down: for how many
 *    months it renews and how many days before the end a party may still
 *    object. The ready-made templates put the clause into the text.
 *  - On the day after the end date the term moves forward by itself — the same
 *    contract, number, text and signatures (src/lib/contract-lifecycle/
 *    auto-renew-ended.ts). The amount grows by one term's amount, so the new
 *    term can be invoiced.
 *  - The reminders count from the last day to object, not from the end:
 *    30, 14 and 7 days before it.
 *  - «Не продлевать» turns the renewal off — the contract then ends on its
 *    date, as any other. The CRM tells the counterparty nothing: the notice is
 *    the company's to send.
 *
 * Pure: dates are calendar days at 00:00 UTC, as everywhere in contracts.
 * Not the «AI renewal» of Settings → AI automation: that one drafts a renewal
 * offer for a client; this one is a clause of the contract itself.
 */

const DAY_MS = 86_400_000

/** Reminders, in days before the last day to object. A subset of the renewal alert windows. */
export const AUTO_RENEW_ALERT_WINDOWS = [30, 14, 7] as const
/** What the window of «on / change» offers; the contract's own term comes first when it is none of these. */
export const AUTO_RENEW_MONTH_CHOICES = [1, 3, 6, 12, 24, 36] as const
export const AUTO_RENEW_NOTICE_CHOICES = [0, 7, 14, 30, 60, 90] as const
export const AUTO_RENEW_DEFAULT_MONTHS = 12
export const AUTO_RENEW_DEFAULT_NOTICE_DAYS = 30
/** The card says «продлён автоматически» for this long after it happened. */
export const AUTO_RENEWED_BANNER_DAYS = 30
/** «What to do now» asks to decide from this many days before the last day to object. */
export const AUTO_RENEW_DECIDE_DAYS = 30

export const AUTO_RENEW_MONTHS_RANGE = { min: 1, max: 120 } as const
export const AUTO_RENEW_NOTICE_RANGE = { min: 0, max: 365 } as const

type Day = Date | string | null | undefined

function day(value: Day): Date | null {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) return null
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}

/** Today as a contract day. */
export function utcDay(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
}

/** The day before `start` plus `months` whole months (a day past the month's end is its last day). */
function lastDayOfMonths(start: Date, months: number): Date {
  const first = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, 1))
  const daysInMonth = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  const sameDay = Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(start.getUTCDate(), daysInMonth))
  return new Date(sameDay - DAY_MS)
}

/**
 * The end of the next term: it starts the day after the current last day and
 * lasts `months` whole months. 31.12.2026 + 12 → 31.12.2027; 28.02.2027 + 12 →
 * 29.02.2028 (the term 01.03 – end of February).
 */
export function nextEndDate(endDate: Date, months: number): Date {
  const end = day(endDate)!
  return lastDayOfMonths(new Date(end.getTime() + DAY_MS), months)
}

/** The last day a party may still object: `noticeDays` before the end. */
export function noticeDeadline(endDate: Day, noticeDays: number | null | undefined): Date | null {
  const end = day(endDate)
  if (!end) return null
  return new Date(end.getTime() - Math.max(0, noticeDays ?? 0) * DAY_MS)
}

/**
 * The contract's own term in whole months — what «for the same term» offers.
 * Null when the term is not whole months (01.01 – 15.07) or has no dates.
 */
export function termMonths(startDate: Day, endDate: Day): number | null {
  const start = day(startDate)
  const end = day(endDate)
  if (!start || !end || end.getTime() < start.getTime()) return null
  const next = new Date(end.getTime() + DAY_MS)
  if (next.getUTCDate() !== start.getUTCDate()) return null
  const months = (next.getUTCFullYear() - start.getUTCFullYear()) * 12 + next.getUTCMonth() - start.getUTCMonth()
  return months >= AUTO_RENEW_MONTHS_RANGE.min && months <= AUTO_RENEW_MONTHS_RANGE.max ? months : null
}

export function validAutoRenewMonths(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= AUTO_RENEW_MONTHS_RANGE.min && (value as number) <= AUTO_RENEW_MONTHS_RANGE.max
}

export function validAutoRenewNoticeDays(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= AUTO_RENEW_NOTICE_RANGE.min && (value as number) <= AUTO_RENEW_NOTICE_RANGE.max
}

export interface AutoRenewContract {
  status: string
  endDate: Day
  autoRenew?: boolean | null
  autoRenewMonths?: number | null
  autoRenewNoticeDays?: number | null
  autoRenewCount?: number | null
  autoRenewedAt?: Day
  autoRenewStoppedAt?: Day
  autoRenewKeptFor?: Day
  terminationDate?: Day
}

/** The statuses of a contract in force — the only ones whose term runs. */
const IN_FORCE = ["active", "renewing"]
/** Closed for good: nothing about the term changes any more. */
const CLOSED = ["expired", "terminated", "cancelled", "renewed"]

export function autoRenewClosed(status: string): boolean {
  return CLOSED.includes(status)
}

export type AutoRenewView =
  /** Never had it, or the contract is closed. */
  | { state: "off" }
  /** It had it, and somebody said «не продлевать»: it ends on its date. */
  | { state: "stopped"; stoppedAt: Date }
  /**
   * It will renew. `decide` — the last day to object is within thirty days and
   * nobody has said «пусть продлевается» for this term yet; `late` — that day
   * has passed.
   */
  | { state: "on"; months: number; noticeDays: number; deadline: Date; renewsOn: Date; nextEnd: Date; daysToDeadline: number; decide: boolean; late: boolean }

/** How the card and the list read a contract's auto-renewal today. */
export function autoRenewView(contract: AutoRenewContract, now: Date = new Date()): AutoRenewView {
  const end = day(contract.endDate)
  if (autoRenewClosed(contract.status)) return { state: "off" }
  if (!contract.autoRenew || !end) {
    const stopped = day(contract.autoRenewStoppedAt)
    return stopped && end ? { state: "stopped", stoppedAt: stopped } : { state: "off" }
  }
  const months = contract.autoRenewMonths ?? AUTO_RENEW_DEFAULT_MONTHS
  const noticeDays = contract.autoRenewNoticeDays ?? AUTO_RENEW_DEFAULT_NOTICE_DAYS
  const deadline = noticeDeadline(end, noticeDays)!
  const today = utcDay(now)
  const daysToDeadline = Math.round((deadline.getTime() - today.getTime()) / DAY_MS)
  const kept = day(contract.autoRenewKeptFor)
  const inForce = IN_FORCE.includes(contract.status)
  return {
    state: "on",
    months,
    noticeDays,
    deadline,
    renewsOn: new Date(end.getTime() + DAY_MS),
    nextEnd: nextEndDate(end, months),
    daysToDeadline,
    late: daysToDeadline < 0,
    decide: inForce && daysToDeadline >= 0 && daysToDeadline <= AUTO_RENEW_DECIDE_DAYS && kept?.getTime() !== end.getTime(),
  }
}

/** Was it renewed by itself recently enough for the card to say so? */
export function recentlyAutoRenewed(contract: Pick<AutoRenewContract, "autoRenewedAt" | "autoRenewCount">, now: Date = new Date()): boolean {
  const at = day(contract.autoRenewedAt)
  if (!at || !contract.autoRenewCount) return false
  return utcDay(now).getTime() - at.getTime() <= AUTO_RENEWED_BANNER_DAYS * DAY_MS
}

/**
 * «2 terms of 12 000,00»: how the amount tile explains a total that grew by
 * renewals. Null when the total is not a whole number of terms — somebody
 * changed it by hand, and the tile then shows the total alone.
 */
export function termsOfAmount(valueAmount: number | null, termAmount: number | null, count: number | null | undefined): { terms: number; termAmount: number } | null {
  if (!count || valueAmount === null || termAmount === null || termAmount <= 0) return null
  const terms = count + 1
  return Math.abs(termAmount * terms - valueAmount) < 0.005 ? { terms, termAmount } : null
}
