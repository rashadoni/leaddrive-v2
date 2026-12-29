/**
 * What a budget of purchasing holds and what is left of it (docs/module-plans/procurement-merge.md, stage 3). Pure: the board, the
 * order that is sent for approval and the file count by the same functions.
 *
 * Money of an order is in one place at a time: asked while it waits for approval, promised once it is approved, spent as the goods
 * arrive. A draft, a refused and a cancelled order hold nothing.
 */
import { COMMITTED_STATUSES, type PurchaseOrderStatus } from "@/lib/procurement/order-status"

export interface BudgetTerms { amount: number; warnPct: number; onOver: "ask" | "warn"; status: "open" | "closed"; start: string; end: string }
/** `sum` — in the currency of the budget; null — its rate was not known that day. `arrived` — the share of the goods that came, 0…1. */
export interface BudgetOrder { status: string; sum: number | null; arrived: number }
export type BudgetState = "ok" | "low" | "over" | "closed" | "ahead" | "past"
export interface BudgetFigures { amount: number; asked: number; promised: number; spent: number; free: number; usedPct: number; state: BudgetState; /** Orders whose rate is not known: they are named, not counted. */ unknown: number; /** At this pace the money ends on this day, before the period does. */ endsOn: string | null }

const cents = (value: number) => Math.round(value * 100) / 100
const DAY = 86_400_000
const at = (day: string) => Date.parse(`${day}T00:00:00Z`)
const text = (moment: number) => new Date(moment).toISOString().slice(0, 10)

export function budgetFigures(terms: BudgetTerms, orders: readonly BudgetOrder[], today: string): BudgetFigures {
  let asked = 0, promised = 0, spent = 0, unknown = 0
  for (const order of orders) {
    const waits = order.status === "pending_approval"
    if (!waits && !COMMITTED_STATUSES.includes(order.status as PurchaseOrderStatus)) continue
    if (order.sum === null) { unknown += 1; continue }
    if (waits) { asked += order.sum; continue }
    const came = order.status === "received" ? order.sum : order.sum * Math.min(1, Math.max(0, order.arrived))
    spent += came
    promised += order.sum - came
  }
  const used = asked + promised + spent, free = cents(terms.amount - used), usedPct = terms.amount > 0 ? Math.round((used / terms.amount) * 100) : used > 0 ? 100 : 0
  const state: BudgetState = terms.status === "closed" ? "closed" : free < 0 ? "over" : today > terms.end ? "past" : today < terms.start ? "ahead" : usedPct >= terms.warnPct ? "low" : "ok"
  // A week is the least that says anything of a pace.
  const gone = Math.floor((at(today) - at(terms.start)) / DAY) + 1, firm = promised + spent
  const ends = gone >= 7 && firm > 0 && free > 0 && today <= terms.end ? at(terms.start) + Math.floor((terms.amount / (firm / gone))) * DAY : null
  return { amount: cents(terms.amount), asked: cents(asked), promised: cents(promised), spent: cents(spent), free, usedPct, state, unknown, endsOn: ends !== null && ends < at(terms.end) ? text(ends) : null }
}

/** The budget an order is taken from: of its own category first, else the one of the whole department. */
export function budgetFor<T extends { departmentId: string; category: string; start: string; end: string; status: string }>(budgets: readonly T[], asked: { departmentId: string | null; category: string | null; day: string }): T | null {
  const fit = budgets.filter((one) => one.status === "open" && one.departmentId === asked.departmentId && one.start <= asked.day && asked.day <= one.end)
  const category = foldCategory(asked.category)
  return fit.find((one) => one.category && foldCategory(one.category) === category) ?? fit.find((one) => !one.category) ?? null
}
export const foldCategory = (value: string | null | undefined) => (value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("az")
export const overlaps = (one: { start: string; end: string }, two: { start: string; end: string }) => one.start <= two.end && two.start <= one.end

export type PeriodKind = "month" | "quarter" | "year"
/** The period a day stands in; `shift` — the next one is 1. */
export function periodOf(kind: PeriodKind, day: string, shift = 0): { start: string; end: string } {
  const [year, month] = [Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1]
  const size = kind === "month" ? 1 : kind === "quarter" ? 3 : 12
  const first = Math.floor(month / size) * size + shift * size
  return { start: text(Date.UTC(year, first, 1)), end: text(Date.UTC(year, first + size, 0)) }
}
/** The next period of the same length: whole months stay whole months. */
export function nextPeriod(start: string, end: string): { start: string; end: string } {
  const [from, to] = [new Date(at(start)), new Date(at(end))], after = new Date(at(end) + DAY)
  const whole = from.getUTCDate() === 1 && after.getUTCDate() === 1
  if (!whole) return { start: text(after.getTime()), end: text(after.getTime() + (to.getTime() - from.getTime())) }
  const months = (after.getUTCFullYear() - from.getUTCFullYear()) * 12 + after.getUTCMonth() - from.getUTCMonth()
  return { start: text(after.getTime()), end: text(Date.UTC(after.getUTCFullYear(), after.getUTCMonth() + months, 0)) }
}
