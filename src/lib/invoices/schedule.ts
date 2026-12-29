/**
 * When a recurring invoice is made and what it costs on that day — the plain rules, for the finance job
 * (recurring-issue.ts), the forecast and the screens «Hər ay» alike (owner 2026-12-28, docs/mockups/invoice-monthly).
 * Pure: no database and no server module, a screen may import it.
 */
import { calculateInvoiceTotals } from "@/lib/invoice-calculations"
import { normalizeTaxRate } from "@/lib/validation/numeric"

/** A schedule that stood longer than this many of its days gets only the last of them. */
export const MAX_RUNS_BACK = 12
export interface Schedule {
  startDate: Date
  frequency: string
  intervalCount: number
  /** For month-based schedules: the day of the month, the shorter months taking their last day. */
  dayOfMonth: number | null
  endDate: Date | null
  /** Days it passes over (YYYY-MM-DD): «Yanvarı burax». They are not days of the schedule at all. */
  skippedDays?: readonly string[]
}

const DAY = 86_400_000
/** «2027-01-05»: a calendar day as the schedule and the screens name it. */
export const isoOf = (at: Date): string => at.toISOString().slice(0, 10)
const utcDay = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
const MONTHS_A_STEP: Record<string, number> = { monthly: 1, quarterly: 3, yearly: 12 }
/** The longest a step of each schedule can be, in days. */
const DAYS_A_STEP: Record<string, number> = { daily: 1, weekly: 7, monthly: 31, quarterly: 93, yearly: 366 }

/**
 * The days of a schedule, from its start, up to `until` (inclusive). Counted from the start each time, not from the last
 * day: 31 January, monthly, is then 28 February and 31 March — not 28 March.
 */
export function scheduleDays(schedule: Schedule, until: Date, limit = 5000): Date[] {
  const start = utcDay(schedule.startDate)
  const end = schedule.endDate ? utcDay(schedule.endDate) : null
  const last = end && end < until ? end : until
  const step = Math.max(1, schedule.intervalCount || 1)
  const passed = new Set(schedule.skippedDays ?? [])
  const days: Date[] = []
  const months = MONTHS_A_STEP[schedule.frequency]
  for (let k = 0; days.length < limit; k++) {
    let day: Date
    if (months) {
      const total = start.getUTCMonth() + k * step * months
      const year = start.getUTCFullYear() + Math.floor(total / 12)
      const month = ((total % 12) + 12) % 12
      const wanted = schedule.dayOfMonth ?? start.getUTCDate()
      day = new Date(Date.UTC(year, month, Math.min(wanted, daysIn(year, month))))
      if (day < start) continue
    } else {
      day = new Date(start.getTime() + k * step * (schedule.frequency === "weekly" ? 7 : 1) * DAY)
    }
    if (day > last) break
    if (!passed.has(isoOf(day))) days.push(day)
  }
  return days
}

/** The schedule's first day after `after`, or null when it has ended. */
export function nextScheduleDay(schedule: Schedule, after: Date): Date | null {
  // A step further for every day passed over: the next day may stand behind all of them.
  const steps = 1 + (schedule.skippedDays?.length ?? 0)
  const horizon = new Date(utcDay(after).getTime() + ((DAYS_A_STEP[schedule.frequency] ?? 31) * Math.max(1, schedule.intervalCount || 1) * steps + 1) * DAY)
  return scheduleDays(schedule, horizon).find((day) => day > after) ?? null
}

/**
 * What a schedule owes by `today`: its days from `nextRunDate` on, the newest `MAX_RUNS_BACK` of them, and no more than
 * `left` (what `maxOccurrences` still allows). `next` is the day after the last one owed.
 */
export function owedDays(schedule: Schedule, nextRunDate: Date | null, today: Date, left: number | null) {
  const from = utcDay(nextRunDate ?? schedule.startDate)
  const all = scheduleDays(schedule, today).filter((day) => day >= from)
  const recent = all.slice(-MAX_RUNS_BACK)
  const due = left === null ? recent : recent.slice(0, Math.max(0, left))
  const lastOwed = all.at(-1) ?? null
  return { due, passedOver: all.length - recent.length, next: nextScheduleDay(schedule, lastOwed ?? new Date(from.getTime() - DAY)) }
}

/** The day a schedule resumes from when it is turned back on: its first day from today — what came while off is not owed. */
export function resumeDay(schedule: Schedule, today: Date): Date | null {
  return nextScheduleDay(schedule, new Date(utcDay(today).getTime() - DAY))
}

/** A schedule of months has one invoice in each of its months. */
export const ofMonths = (frequency: string) => frequency in MONTHS_A_STEP

/**
 * The next day of a schedule whose days were changed after it has made invoices. A day behind is not owed, and a month
 * that has its invoice does not get a second one: moved from the 5th to the 15th in the middle of December, it goes on
 * from January.
 */
export function nextAfterChange(schedule: Schedule, lastRun: Date, today: Date): Date | null {
  const done = ofMonths(schedule.frequency) ? new Date(Date.UTC(lastRun.getUTCFullYear(), lastRun.getUTCMonth() + 1, 0)) : utcDay(lastRun)
  const yesterday = new Date(utcDay(today).getTime() - DAY)
  return nextScheduleDay(schedule, done > yesterday ? done : yesterday)
}

/**
 * A schedule's payment terms as an invoice's. Until 2026-12-15 the schedule form wrote «net_15» while every invoice
 * reads «net15», so its invoices fell to the default 30 days whatever was chosen; a schedule saved so is read here.
 * «net_7» had no invoice spelling at all: it becomes «custom» with its 7 days.
 */
export function invoiceTerms(raw: string | null | undefined): { paymentTerms: string; paymentTermsDays: number | null } {
  const terms = (raw ?? "").trim() || "net30"
  const net = /^net_?(\d{1,3})$/.exec(terms)
  if (!net) return { paymentTerms: terms, paymentTermsDays: null }
  const days = Number(net[1])
  return [15, 30, 45, 60].includes(days) ? { paymentTerms: `net${days}`, paymentTermsDays: null } : { paymentTerms: "custom", paymentTermsDays: days }
}

/** A schedule as its row keeps it: what the days ahead are counted from. */
export interface RunRule extends Schedule {
  isActive: boolean
  nextRunDate: Date | null
  maxOccurrences: number | null
  totalGenerated: number
}

/** The days it will still make an invoice for, the nearest first: at most `take` of them, up to `until` when it is named. */
export function comingRuns(rule: RunRule, take: number, until?: Date): Date[] {
  if (!rule.isActive) return []
  const left = rule.maxOccurrences == null ? take : Math.min(take, Math.max(0, rule.maxOccurrences - rule.totalGenerated))
  const from = utcDay(rule.nextRunDate ?? rule.startDate)
  const reach = new Date(from.getTime() + ((DAYS_A_STEP[rule.frequency] ?? 31) * Math.max(1, rule.intervalCount || 1) * (take + (rule.skippedDays?.length ?? 0)) + 1) * DAY)
  return scheduleDays(rule, until && until < reach ? until : reach).filter((day) => day >= from).slice(0, left)
}

export interface PricedItem { id: string; quantity: number; unitPrice: number; discount: number }

/** The prices a schedule will have from a day on. `told` — the customer was written to about them. */
export interface NextPrices { from: string; prices: Record<string, number>; told?: { at: string; to: string } }

/** The change kept on the row; null — there is none, or what is there cannot be read. */
export function readNextPrices(value: unknown): NextPrices | null {
  if (!value || typeof value !== "object") return null
  const { from, prices, told } = value as { from?: unknown; prices?: unknown; told?: { at?: unknown; to?: unknown } }
  if (typeof from !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !prices || typeof prices !== "object") return null
  const own = Object.fromEntries(Object.entries(prices as Record<string, unknown>).filter((pair): pair is [string, number] => typeof pair[1] === "number" && Number.isFinite(pair[1]) && pair[1] >= 0))
  return { from, prices: own, ...(typeof told?.at === "string" && typeof told.to === "string" ? { told: { at: told.at, to: told.to } } : {}) }
}

/** The lines at the prices of that day. */
export function itemsOn<T extends PricedItem>(items: readonly T[], change: NextPrices | null, day: string): T[] {
  if (!change || day < change.from) return [...items]
  return items.map((item) => (change.prices[item.id] === undefined ? item : { ...item, unitPrice: change.prices[item.id] }))
}

/** What an invoice of these lines comes to, VAT included — by the same count as the invoice itself. */
export function totalOf(items: readonly PricedItem[], taxRate: number, includeVat: boolean): number {
  return calculateInvoiceTotals(items.map((item) => ({ quantity: item.quantity, unitPrice: item.unitPrice, discount: item.discount || 0 })), "percentage", 0, normalizeTaxRate(taxRate || 0), includeVat).totalAmount
}

/** A price raised by a percent, as people write one: whole from a hundred on, to the ten kopecks from ten. Never less than a kopeck more. */
export function raisedTotal(total: number, percent: number): number {
  const exact = total * (1 + percent / 100)
  const step = total >= 100 ? 1 : total >= 10 ? 10 : 100
  return Math.max(Math.round(exact * step) / step, Math.round((total + 0.01) * 100) / 100)
}

/**
 * The prices of the lines that make the invoice come to `total`: every line moves in the same proportion, and what
 * rounding left over goes to the line it moves least. Two digits when they are enough, four when a count of many would
 * miss the sum; null — there is nothing to move, the invoice is free.
 */
export function pricesFor(items: readonly PricedItem[], total: number, taxRate: number, includeVat: boolean): { prices: Record<string, number>; total: number } | null {
  const now = totalOf(items, taxRate, includeVat)
  if (now <= 0 || !(total > 0)) return null
  const weight = (item: PricedItem) => item.quantity * (1 - (item.discount || 0) / 100)
  const finest = [...items].filter((item) => weight(item) > 0 && item.unitPrice > 0).sort((a, b) => weight(a) - weight(b))[0]
  const tax = includeVat ? 1 + normalizeTaxRate(taxRate || 0) : 1
  const tries = [100, 10_000].flatMap((digits) => {
    const round = (price: number) => Math.round(price * digits) / digits
    const moved = items.map((item) => ({ ...item, unitPrice: round(item.unitPrice * (total / now)) }))
    const left = (total - totalOf(moved, taxRate, includeVat)) / tax / weight(finest)
    return [moved, moved.map((item) => (item.id === finest.id ? { ...item, unitPrice: Math.max(0, round(item.unitPrice + left)) } : item))]
  }).map((moved) => ({ prices: Object.fromEntries(moved.map((item) => [item.id, item.unitPrice])), total: totalOf(moved, taxRate, includeVat) }))
  // The first of the closest: the plainer prices when both make the sum.
  return tries.reduce((best, one) => (Math.abs(one.total - total) < Math.abs(best.total - total) - 0.001 ? one : best))
}

/** The first days of the months a new price may start from: those of the nearest three invoices. */
export const priceMonths = (runs: readonly Date[]): string[] => [...new Set(runs.map((day) => `${isoOf(day).slice(0, 7)}-01`))].slice(0, 3)
