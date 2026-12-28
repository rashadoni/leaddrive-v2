/**
 * «Pul proqnozu» — the rules (owner 2026-12-27, docs/mockups/owner-money — «Давай, строй»): what will be on the accounts
 * at the end of each of the next thirteen weeks. Pure functions over what the store reads: the screen, «Nə olar, əgər…»
 * and Monday's letter cannot say different things. Nothing here is asked of an AI.
 *
 * - It begins with what the bank said. No statement — no forecast, never a zero.
 * - What a document promises stands on its day. A customer's debt that is late beyond their habit is not counted until
 *   somebody presses «count it as collected»: money that did not come once is not a plan.
 * - What no document says yet — new sales, the usual spending, salaries, taxes — is taken from the last three months and
 *   marked «expected». Expected sales can be switched off; expected spending cannot: a forecast must not look better
 *   because the company has not entered its rent.
 * - One currency at a time: there are no exchange rates.
 */
import { cents } from "@/lib/finance/open-items"

export const FORECAST_WEEKS = 13
const DAY_MS = 86_400_000
export const isoDay = (date: Date): string => date.toISOString().slice(0, 10)
export const dayAt = (day: string): Date => new Date(`${day}T00:00:00.000Z`)
export const addDays = (day: string, days: number): string => isoDay(new Date(dayAt(day).getTime() + days * DAY_MS))
const daysBetween = (from: string, to: string): number => Math.round((dayAt(to).getTime() - dayAt(from).getTime()) / DAY_MS)

export type ForecastSource = "invoice" | "recurring" | "contract" | "bill" | "order" | "monthly" | "salary" | "tax" | "sales" | "spending"
/** `expected` — no document says it: the company's own last months do. */
export type ForecastBasis = "document" | "repeats" | "expected"

export interface ForecastItem {
  id: string
  on: string
  /** More than zero comes in, less than zero goes out. */
  amount: number
  who: string | null
  what: string | null
  source: ForecastSource
  basis: ForecastBasis
  href: string | null
  /** The customer usually pays so many days after the due day; the day above already has them. */
  habit?: number
  /** The customer named this day on the page of the invoice. */
  named?: boolean
}

export interface ForecastDebt { id: string; who: string | null; number: string; amount: number; days: number; href: string }

/** Monday of the week a day is in. */
export function mondayOf(day: string): string {
  return addDays(day, -((dayAt(day).getUTCDay() + 6) % 7))
}

export interface WeekSpan { from: string; to: string }
/** The current week from today on, then whole weeks. */
export function weeksFrom(today: string, count = FORECAST_WEEKS): WeekSpan[] {
  const monday = mondayOf(today)
  return Array.from({ length: count }, (_, index) => ({ from: index === 0 ? today : addDays(monday, index * 7), to: addDays(monday, index * 7 + 6) }))
}
/** −1 — after the last week. What is earlier than today is to be paid now. */
export function weekOf(day: string, weeks: readonly WeekSpan[]): number {
  if (day <= weeks[0].to) return 0
  return weeks.findIndex((week) => day >= week.from && day <= week.to)
}

export interface ForecastWeek extends WeekSpan { start: number; in: number; out: number; end: number }
export function runWeeks(cash: number, items: readonly ForecastItem[], spans: readonly WeekSpan[]): ForecastWeek[] {
  const sums = spans.map(() => ({ in: 0, out: 0 }))
  for (const item of items) {
    const week = weekOf(item.on, spans)
    if (week < 0) continue
    if (item.amount > 0) sums[week].in += item.amount
    else sums[week].out += item.amount
  }
  let left = cash
  return spans.map((span, index) => {
    const start = left
    left = cents(left + sums[index].in + sums[index].out)
    return { ...span, start, in: cents(sums[index].in), out: cents(sums[index].out), end: left }
  })
}

// ─── What the last months say ────────────────────────────────────────────────

/** Not later than this: one payment half a year late says nothing about the next. */
const HABIT_MAX = 60
export const HABIT_MIN_INVOICES = 3
/** How many days after the due day a customer usually pays; 0 — on time, earlier, or too little is known. */
export function habitOf(delays: readonly number[]): number {
  if (delays.length < HABIT_MIN_INVOICES) return 0
  const sorted = [...delays].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
  return Math.min(HABIT_MAX, Math.max(0, Math.round(median)))
}

/**
 * What usually comes (or goes) beyond the documents: the weekly average, less what the documents already say by that week.
 * Counted on the running sum — a week with a large contract covers the thin weeks after it, so one sum is not both
 * promised and expected. `usual` and the answer are without a sign.
 */
export function expectedBeyond(usual: number, documented: readonly number[], share: (week: number) => number = () => 1): number[] {
  let should = 0
  let have = 0
  return documented.map((sum, week) => {
    should += usual * share(week)
    have += sum
    const more = Math.max(0, should - have)
    have += more
    return cents(more)
  })
}

export interface PastPayment { on: string; amount: number }
/** Something paid every month (salaries, taxes): how much a month and on which day. Null — not seen in two different months. */
export function monthlyHabit(payments: readonly PastPayment[]): { amount: number; day: number } | null {
  const months = new Map<string, { sum: number; day: number; largest: number }>()
  for (const payment of payments) {
    const key = payment.on.slice(0, 7)
    const month = months.get(key) ?? { sum: 0, day: 1, largest: 0 }
    month.sum += payment.amount
    if (payment.amount > month.largest) { month.largest = payment.amount; month.day = Number(payment.on.slice(8, 10)) }
    months.set(key, month)
  }
  if (months.size < 2) return null
  const all = [...months.values()]
  const days = all.map((month) => month.day).sort((a, b) => a - b)
  return { amount: cents(all.reduce((sum, month) => sum + month.sum, 0) / all.length), day: days[days.length >> 1] }
}

/** That day of every month from `after` (exclusive) to `until`; a short month takes its last one. */
export function monthDays(day: number, after: string, until: string): string[] {
  const days: string[] = []
  const first = dayAt(after)
  for (let step = 0; ; step++) {
    const [year, month] = [first.getUTCFullYear(), first.getUTCMonth() + step]
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
    const on = isoDay(new Date(Date.UTC(year, month, Math.min(day, last))))
    if (on > until) return days
    if (on > after) days.push(on)
  }
}

// ─── What the screen shows ───────────────────────────────────────────────────

export interface ForecastFacts {
  today: string
  currency: string
  currencies: string[]
  /** null — no statement speaks for this currency. */
  cash: number | null
  /** The newest statement's day, and the accounts none speaks for. */
  on: string | null
  unknown: string[]
  items: ForecastItem[]
  /** Late beyond the customer's habit: not counted. The largest first. */
  debts: ForecastDebt[]
  /** Suppliers' payments whose day is behind: they stand in this week. */
  late: { count: number; amount: number }
  /** To be paid, with no day named: not counted, and said. */
  undated: { count: number; amount: number }
  reserve: number
}

/** What a person tries on the screen. Nothing of it is written anywhere. */
export interface ForecastTry { sales: boolean; collected: readonly string[]; moved: Readonly<Record<string, string>> }
export const NOTHING_TRIED: ForecastTry = { sales: true, collected: [], moved: {} }

export const STALE_DAYS = 7
export const isStale = (facts: Pick<ForecastFacts, "on" | "today">): boolean => !!facts.on && daysBetween(facts.on, facts.today) > STALE_DAYS

export function triedItems(facts: ForecastFacts, tried: ForecastTry): ForecastItem[] {
  // Collected — not today: a week to ring and a day for the bank.
  const soon = addDays(facts.today, 7)
  return [
    ...facts.items.filter((item) => tried.sales || item.source !== "sales").map((item) => (tried.moved[item.id] ? { ...item, on: tried.moved[item.id] } : item)),
    ...facts.debts.filter((debt) => tried.collected.includes(debt.id)).map((debt): ForecastItem => ({
      id: `debt:${debt.id}`, on: soon, amount: debt.amount, who: debt.who, what: debt.number, source: "invoice", basis: "document", href: debt.href,
    })),
  ]
}

/** `short` — the first week that ends with less than nothing, −1 — none; `lowest` — the one with the least. */
export interface Forecast { weeks: ForecastWeek[]; items: ForecastItem[]; lowest: number; short: number; state: "short" | "low" | "enough" }
/** null — there is nothing to begin with. */
export function forecastOf(facts: ForecastFacts, tried: ForecastTry = NOTHING_TRIED): Forecast | null {
  if (facts.cash === null) return null
  const items = triedItems(facts, tried)
  const weeks = runWeeks(facts.cash, items, weeksFrom(facts.today))
  const lowest = weeks.reduce((low, week, index) => (week.end < weeks[low].end ? index : low), 0)
  const end = weeks[lowest].end
  return { weeks, items, lowest, short: weeks.findIndex((week) => week.end < 0), state: end < 0 ? "short" : end < facts.reserve ? "low" : "enough" }
}

export interface ForecastStep { kind: "collect" | "move"; id: string; who: string | null; what: string | null; amount: number; days?: number; from?: string; to?: string; href: string | null }
const STEPS = 3
/**
 * What could be done about the thinnest week: the largest debts to collect, and the largest payments of a supplier due by
 * then to agree another day for. Salaries, taxes and the rent are not offered: they are not put off by asking.
 */
export function stepsFor(facts: ForecastFacts): ForecastStep[] {
  const plain = forecastOf(facts)
  if (!plain || plain.state === "enough") return []
  const low = plain.weeks[plain.lowest]
  const collect = facts.debts.slice(0, STEPS).map((debt): ForecastStep => ({ kind: "collect", id: debt.id, who: debt.who, what: debt.number, amount: debt.amount, days: debt.days, href: debt.href }))
  const to = addDays(low.to, 8)
  // Put off beyond the last week, a payment would only leave the picture.
  const move = to > plain.weeks[plain.weeks.length - 1].to ? [] : facts.items
    .filter((item) => item.source === "bill" && item.basis === "document" && item.on > facts.today && item.on <= low.to)
    .sort((a, b) => a.amount - b.amount)
    .slice(0, STEPS)
    .map((item): ForecastStep => ({ kind: "move", id: item.id, who: item.who, what: item.what, amount: -item.amount, from: item.on, to, href: item.href }))
  // One of each kind at least, when there is one.
  const first = [collect[0], move[0]].filter((step): step is ForecastStep => !!step)
  const rest = [...collect.slice(1), ...move.slice(1)].sort((a, b) => b.amount - a.amount)
  return [...first, ...rest].slice(0, STEPS)
}

export const RESERVE_STEP = 1000
export const RESERVE_MAX = 100_000_000
export function readReserve(settings: unknown): number {
  const value = (settings as { cashForecast?: { reserve?: unknown } } | null)?.cashForecast?.reserve
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= RESERVE_MAX ? value : 0
}
