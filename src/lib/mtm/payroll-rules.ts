/**
 * The rules of pay as the accountant answered them on 2026-12-25 (owner's message of that day; written out in
 * docs/module-plans/hr-pay-and-orders.md with the sources). A private company outside oil and gas, in manats, 2026 and
 * 2027. **A rule that is not among his answers is not written here as a formula** — it is asked for as a sum.
 *
 * Money is whole qəpik, time is whole minutes; what is between is kept exact and rounded once. Pure.
 */
import { part, SETTLEMENT_RATES, type SettlementRates } from "@/lib/mtm/final-settlement"

type Band = readonly [upTo: number | null, rate: number]
/** What each band takes of a sum, in ten-thousandths, rounded once. */
function taken(cents: number, table: readonly Band[]): number {
  let sum = 0, from = 0
  for (const [upTo, rate] of table) {
    const inside = Math.min(cents, upTo ?? cents) - from
    if (inside <= 0) break
    sum += inside * rate; from = upTo ?? cents
  }
  return part(sum, 1, 10_000)
}

// ── The tax and the insurance of a person ────────────────────────────────────────────────────────────────────

export const STATUS_RELIEFS = [800, 400, 200, 100] as const
export type StatusRelief = (typeof STATUS_RELIEFS)[number]
/** `status` — the largest one the person has a paper for, in manats: only one of them applies. `dependents` — three or more. */
export interface Relief { status: StatusRelief | null; dependents: boolean }
/**
 * The rates are those of the month that is paid for, whenever the money comes: a December paid in January is taxed as a
 * December (answer 1).
 */
export const payrollRates = (month: string): SettlementRates | null => SETTLEMENT_RATES[Number(month.slice(0, 4))] ?? null
/** What goes off the income before the tax. All of it only at the main job; the 200 AZN — while the income is within 2 500 (answer 11). */
export function reliefOf(income: number, mainJob: boolean, relief: Relief, rates: SettlementRates): { status: number; dependents: number; standard: number } {
  if (!mainJob) return { status: 0, dependents: 0, standard: 0 }
  return { status: (relief.status ?? 0) * 100, dependents: relief.dependents ? 5000 : 0, standard: income <= rates.exemptUpTo ? rates.exempt : 0 }
}
export function payrollTax(income: number, mainJob: boolean, relief: Relief, rates: SettlementRates): number {
  const off = reliefOf(income, mainJob, relief, rates)
  return taken(Math.max(0, income - off.status - off.dependents - off.standard), rates.income)
}
/** What the company pays on top, from the same base as the person's insurance (answer 10): one table for both years. */
const EMPLOYER = { social: [[20_000, 2200], [800_000, 1500], [null, 1100]], unemployment: [[null, 50]], medical: [[250_000, 200], [null, 50]] } as const
export interface EmployerCost { social: number; unemployment: number; medical: number }
export const employerCost = (base: number): EmployerCost => ({ social: taken(base, EMPLOYER.social), unemployment: taken(base, EMPLOYER.unemployment), medical: taken(base, EMPLOYER.medical) })

// ── Hours ────────────────────────────────────────────────────────────────────────────────────────────────────

/** An hour over the schedule — twice the hour of the salary; the hour is the salary over the hours of that month (answer 5). */
export const overtimePay = (salary: number, minutes: number, norm: number) => (norm > 0 ? part(salary, minutes * 2, norm) : 0)
/** A day off or a holiday, on top of the salary: once within the hours of the month, twice over them. */
export function offdayPay(salary: number, minutes: number, worked: number, ownNorm: number, norm: number): { cents: number; within: number; over: number } {
  const within = Math.min(minutes, Math.max(0, ownNorm - worked)), over = minutes - within
  return { cents: norm > 0 ? part(salary, within + over * 2, norm) : 0, within, over }
}
export const NIGHT_RATES = [20, 40] as const
/** 20 — work between 22:00 and 06:00; 40 — the night shift where people work in several shifts. One or the other, never both (answer 6). */
export type NightRate = (typeof NIGHT_RATES)[number]
export const nightPay = (salary: number, minutes: number, rate: NightRate, norm: number) => (norm > 0 ? part(salary, minutes * rate, norm * 100) : 0)

// ── Illness ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The first days of one illness are the company's; the rest is the state's (answer 2). */
export const SICK_COMPANY_DAYS = 14
/** Illnesses that began earlier are paid by the rules of that time. */
export const SICK_RULE_FROM = "2026-05-01"
export const SICK_RECORD_MONTHS = 6
/** The least pension of a year, in qəpik: 25 of them are one of the two limits of a month. */
const LEAST_PENSION: Readonly<Record<number, number>> = { 2026: 32_000 }
export type SickRefusal = "before" | "limit" | "noDays"
/**
 * The pay for the company's days: what was earned in the four quarters, over their calendar days without those taken out,
 * for the days. Where a month's limit is reached, or the least pension of the year is not known and it might be, the sum is
 * the accountant's: how a limit is shared between the payers no answer says.
 */
export function sickPay(input: { start: string; month: string; salary: number; earned: number; quarterDays: number; excluded: number; companyDays: number; monthDays: number }): { cents: number; daily: number } | { refused: SickRefusal } {
  const by = input.quarterDays - input.excluded
  if (input.start < SICK_RULE_FROM) return { refused: "before" }
  if (by <= 0) return { refused: "noDays" }
  const pension = LEAST_PENSION[Number(input.month.slice(0, 4))] ?? Math.max(...Object.values(LEAST_PENSION)), limit = Math.min(pension * 25, input.salary * 2)
  if (part(input.earned, input.monthDays, by) > limit) return { refused: "limit" }
  return { cents: part(input.earned, input.companyDays, by), daily: part(input.earned, 1, by) }
}

// ── A trip, a leave ──────────────────────────────────────────────────────────────────────────────────────────

/** The working days of a trip are paid by the average of the two calendar months before it, in place of the salary (answer 7). */
export const tripPay = (earned: number, workDays: number, days: number) => (workDays > 0 ? part(earned, days, workDays) : 0)
/** The average month over 30,4 for each calendar day; the days of each month are that month's income (answer 4). */
export const leavePay = (monthly: number, days: number) => part(monthly, days * 10, 304)

/**
 * From this day a leave is not paid less than the salary for the working days inside it (Labour Code, art. 111; the
 * accountant's answer of 2026-12-28, docs/module-plans/MEZUNIYYET_AUDITI_AZ.md). A leave that began earlier keeps the average
 * alone: whether the change reaches it, nothing we could read says. The day itself is from one article about the law of
 * 30.12.2025, not from its text: to be put right here if the official one names another.
 */
export const LEAVE_FLOOR_FROM = "2026-01-16"
/** One leave inside one month. */
export interface LeavePart {
  /** Its first day, in whatever month that is. */
  from: string
  /** The calendar days it is charged for, and the working days of the person's own schedule among them. */
  days: number
  workDays: number
  /** The monthly pay of the contract in force on its first day; null — none is written. */
  last: number | null
}
export interface LeaveDue {
  cents: number
  average: number
  /** What the salary gives for the same working days; null — the rule does not reach these days. */
  floor: number | null
}
/**
 * Leave pay of one month: for each leave in it the larger of the average for its calendar days and the salary for its
 * working days. Months are compared apart and only then added up; the month's own norm is the whole month's, not what is left
 * of it. Compared exactly, rounded once. Null — there is something to compare with and it is not known: no salary for the day
 * the leave began, or no working day on the month's schedule.
 */
export function leaveDue(monthly: number, parts: readonly LeavePart[], norm: number): LeaveDue | null {
  const days = parts.reduce((sum, one) => sum + one.days, 0), average = leavePay(monthly, days), under = parts.filter((one) => one.from >= LEAVE_FLOOR_FROM)
  if (!under.length) return { cents: average, average, floor: null }
  if (norm <= 0 || under.some((one) => one.workDays > 0 && one.last === null)) return null
  // Both sums over 304 × the norm: a fraction of a qəpik decides nothing by being rounded early.
  const by = BigInt(304) * BigInt(norm), two = BigInt(2), round = (sum: bigint) => Number((sum * two + by) / (by * two))
  let due = BigInt(0), floor = BigInt(0)
  for (const one of parts) {
    const mean = BigInt(monthly) * BigInt(one.days * 10) * BigInt(norm), own = one.from >= LEAVE_FLOOR_FROM ? BigInt(one.last ?? 0) * BigInt(one.workDays) * BigInt(304) : BigInt(0)
    due += own > mean ? own : mean; floor += own
  }
  return { cents: round(due), average, floor: round(floor) }
}

// ── What is held back ────────────────────────────────────────────────────────────────────────────────────────

/** Alimony is a share of what is left after the income tax, before the insurance (answer 9). */
export const alimonyOf = (income: number, tax: number, percent: number) => part(Math.max(0, income - tax), Math.round(percent * 100), 10_000)
/** The most that may be held of the income after the tax, in percent: alimony, other writs, anything else. */
export const HELD_LIMITS = { alimony: 70, debt: 50, other: 20 } as const
