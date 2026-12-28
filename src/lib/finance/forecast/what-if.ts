/**
 * «Nə olar, əgər…» (docs/mockups/owner-money): a branch, a loan or a new employee laid over the same thirteen weeks, three
 * times — the money it brings as hoped, better and worse. Pure, and written nowhere: no payment, no entry.
 */
import { cents } from "@/lib/finance/open-items"
import { addDays, dayAt, isoDay, type ForecastWeek } from "./weeks"

export const PLAN_KINDS = ["branch", "loan", "hire"] as const
export type PlanKind = (typeof PLAN_KINDS)[number]
export interface PlanInput {
  kind: PlanKind
  start: string
  /** Spent at once; of a loan — borrowed. */
  once: number
  /** Spent every month; a loan's payment is counted, not asked. */
  monthly: number
  /** What it brings in a month. */
  brings: number
  /** Percent a year and months, of a loan. */
  rate: number
  months: number
}
export const CASES = [{ id: "good", share: 1.2 }, { id: "usual", share: 1 }, { id: "bad", share: 0.6 }] as const
export type CaseId = (typeof CASES)[number]["id"]

/** Equal payments a month: the usual loan of a bank. */
export function loanPayment(sum: number, rate: number, months: number): number {
  const term = Math.max(1, Math.round(months))
  const part = rate / 1200
  return cents(part > 0 ? (sum * part) / (1 - (1 + part) ** -term) : sum / term)
}

/** The same day so many months later; a shorter month takes its last one. */
export function monthsLater(day: string, count: number): string {
  const date = dayAt(day)
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + count + 1, 0)).getUTCDate()
  return isoDay(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + count, Math.min(date.getUTCDate(), last))))
}

export interface PlanCase {
  id: CaseId
  share: number
  ends: number[]
  /** The least there is at the end of a week, and which week. */
  low: number
  lowWeek: number
  /** The first week with less than nothing; −1 — none. */
  shortWeek: number
  /** What a month leaves once it brings money. */
  net: number
  /** In how many months what was spent is back; null — never, and of a loan: it is not «paid back» by itself. */
  back: number | null
  /** Over the first twelve months, without the borrowed sum. */
  year: number
}

export function planCases(weeks: readonly ForecastWeek[], input: PlanInput): PlanCase[] {
  const loan = input.kind === "loan"
  const payment = loan ? loanPayment(input.once, input.rate, input.months) : input.monthly
  const until = weeks[weeks.length - 1].to
  return CASES.map(({ id, share }) => {
    const brings = input.brings * share
    // The first month is spent before anything comes; a loan's money works from its first month.
    const moves: { on: string; amount: number }[] = [{ on: input.start, amount: loan ? input.once : -input.once }]
    for (let month = 1; ; month++) {
      const on = monthsLater(input.start, month)
      if (on > until) break
      if (!loan || month <= input.months) moves.push({ on, amount: -payment })
      if (loan || month > 1) moves.push({ on, amount: brings })
    }
    const ends = weeks.map((week) => cents(week.end + moves.reduce((sum, move) => sum + (move.on <= week.to ? move.amount : 0), 0)))
    const lowWeek = ends.reduce((low, end, index) => (end < ends[low] ? index : low), 0)
    const net = cents(brings - payment)
    const spent = input.once + input.monthly
    return {
      id, share, ends, low: ends[lowWeek], lowWeek, shortWeek: ends.findIndex((end) => end < 0), net,
      back: loan || net <= 0 ? null : spent <= 0 ? 1 : 1 + Math.ceil(spent / net - 1e-9),
      year: cents(loan ? brings * 12 - payment * Math.min(12, input.months) : brings * 11 - payment * 12 - input.once),
    }
  })
}

/** Days a plan may begin on: next week, and the first days of the two months after. */
export function planStarts(today: string): string[] {
  const date = dayAt(today)
  const first = (step: number) => isoDay(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + step, 1)))
  return [addDays(today, 7), first(1) > addDays(today, 10) ? first(1) : first(2), first(1) > addDays(today, 10) ? first(2) : first(3)]
}
