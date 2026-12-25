import { addDateKeyDays, isDateKey } from "@/lib/mtm/mobile-week"

/**
 * Annual leave by the employee's own work year (owner, 2026-12-13, «Давай» on the leave mock).
 *
 * The Labour Code gives leave for a work year that starts on the hire date, not on 1 January, so
 * the former yearly norms — a category, a service start and a carry-over typed for everyone every
 * January — answered a question no accountant asks. Here HR gives the hire date and, for people who
 * worked before the company came to LeadDrive, what they had already used; everything else follows.
 *
 * Pure: no database, no clock. Days are calendar days except holidays.
 */

/** The Labour Code's basic leave, until the company sets its own norm. */
export const DEFAULT_LEAVE_NORM_DAYS = 21
/** The first leave is due after six months of work. */
export const LEAVE_WAIT_MONTHS = 6
/** An hourly annual leave has no legal conversion; it is charged by the eight-hour day. */
const HOURLY_DAY_MINUTES = 480
const MAX_WORK_YEARS = 80

export type LeaveWorkYear = { from: string; to: string }
export type LeaveNorm = { since: string | null; days: number }
export type LeaveEntitlement = { since: string; baseDays: number | null; extraDays: number }
export type LeaveOpening = { workYearStart: string; usedDays: number; carryDays: number }
export type LeaveFacts = {
  /** The latest hire or re-hire; leave of an earlier employment was settled when it ended. */
  hireDate: string | null
  /** The day the card appeared in LeadDrive: leave used before it is not in the requests. */
  cardSince: string
  /** Oldest first. */
  entitlements: readonly LeaveEntitlement[]
  opening: LeaveOpening | null
  /** Oldest first. */
  norms: readonly LeaveNorm[]
  /** Approved annual leave: date → the share of that day it takes. */
  taken: ReadonlyMap<string, number>
}
export type LeaveBalance = {
  state: "READY" | "HIRE_DATE_MISSING" | "OPENING_MISSING"
  hireDate: string | null
  workYear: LeaveWorkYear | null
  baseDays: number | null
  extraDays: number | null
  /** Left over from earlier work years; negative when they were overdrawn. */
  carryDays: number | null
  /** base + extra + carry */
  entitledDays: number | null
  usedDays: number | null
  plannedDays: number | null
  remainingDays: number | null
  /** The first day of the first leave, while it has not come yet. */
  eligibleFrom: string | null
}

const round = (value: number) => Math.round(value * 100) / 100
const pad = (value: number, size = 2) => String(value).padStart(size, "0")
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

/** The n-th anniversary of a date. Someone hired on 29 February starts a common year on 1 March. */
export function leaveAnniversary(start: string, years: number): string {
  const year = Number(start.slice(0, 4)) + years
  const rest = start.slice(4)
  return rest === "-02-29" && daysInMonth(year, 2) === 28 ? `${pad(year, 4)}-03-01` : `${pad(year, 4)}${rest}`
}
export function addLeaveMonths(start: string, months: number): string {
  const index = Number(start.slice(0, 4)) * 12 + Number(start.slice(5, 7)) - 1 + months
  const year = Math.floor(index / 12), month = index % 12 + 1
  return `${pad(year, 4)}-${pad(month)}-${pad(Math.min(Number(start.slice(8)), daysInMonth(year, month)))}`
}
/** The work year a date falls into; null before the hire date. */
export function leaveWorkYear(hireDate: string, date: string): LeaveWorkYear | null {
  if (!isDateKey(hireDate) || !isDateKey(date) || date < hireDate) return null
  let years = Number(date.slice(0, 4)) - Number(hireDate.slice(0, 4))
  if (leaveAnniversary(hireDate, years) > date) years -= 1
  return { from: leaveAnniversary(hireDate, years), to: addDateKeyDays(leaveAnniversary(hireDate, years + 1), -1) }
}
/** The dates a leave is charged for: every calendar day but the holidays. */
export function leaveChargedDates(from: string, to: string, holidays: ReadonlySet<string>): string[] {
  const dates: string[] = []
  for (let date = from; date <= to; date = addDateKeyDays(date, 1)) if (!holidays.has(date)) dates.push(date)
  return dates
}
/** The share of a day an hourly annual leave takes. */
export function hourlyLeaveShare(minutes: number): number {
  return Math.min(1, Math.max(0, minutes) / HOURLY_DAY_MINUTES)
}

/** What applied to a work year: the latest value written before that year ended; a first value covers what came before it. */
function inForce<T extends { since: string | null }>(values: readonly T[], year: LeaveWorkYear): T | undefined {
  return values.filter(value => value.since === null || value.since <= year.to).at(-1) ?? values[0]
}

/** Whether HR still has to say how much leave was used before LeadDrive: only someone who could already have taken it. */
export function leaveOpeningNeeded(facts: Pick<LeaveFacts, "hireDate" | "cardSince" | "opening">): boolean {
  return !!facts.hireDate && !openingOf(facts) && addLeaveMonths(facts.hireDate, LEAVE_WAIT_MONTHS) <= facts.cardSince
}
/** An opening written for an earlier employment says nothing about this one. */
function openingOf({ hireDate, opening }: Pick<LeaveFacts, "hireDate" | "opening">): LeaveOpening | null {
  return opening && hireDate && opening.workYearStart >= hireDate ? opening : null
}

/**
 * The balance of the work year that `asOf` falls into — today for the lists, the leave's first day
 * for a request, so a leave in February of the next work year is weighed against that year too. A
 * day is charged to the work year it falls into; what is left, or overdrawn, moves to the next one.
 */
export function leaveBalance(facts: LeaveFacts, asOf: string, today: string = asOf): LeaveBalance {
  const empty: LeaveBalance = { state: "HIRE_DATE_MISSING", hireDate: facts.hireDate, workYear: null, baseDays: null, extraDays: null,
    carryDays: null, entitledDays: null, usedDays: null, plannedDays: null, remainingDays: null, eligibleFrom: null }
  if (!facts.hireDate || !isDateKey(facts.hireDate)) return empty
  // Hired, but the first day is still ahead: the first work year is the one to show.
  const target = leaveWorkYear(facts.hireDate, asOf) ?? leaveWorkYear(facts.hireDate, facts.hireDate)!
  const firstLeave = addLeaveMonths(facts.hireDate, LEAVE_WAIT_MONTHS)
  const result: LeaveBalance = { ...empty, workYear: target, eligibleFrom: firstLeave > today ? firstLeave : null }
  if (leaveOpeningNeeded(facts)) return { ...result, state: "OPENING_MISSING" }
  const opening = openingOf(facts)
  let year = opening ? leaveWorkYear(facts.hireDate, opening.workYearStart)! : leaveWorkYear(facts.hireDate, facts.hireDate)!
  let carry = opening?.carryDays ?? 0
  // Asked about a time before the opening: nothing is known about it but the opening itself.
  const last = target.from < year.from ? year : target
  for (let guard = 0; guard < MAX_WORK_YEARS; guard += 1) {
    const entitlement = inForce(facts.entitlements, year)
    const baseDays = entitlement?.baseDays ?? inForce(facts.norms, year)?.days ?? DEFAULT_LEAVE_NORM_DAYS
    const extraDays = entitlement?.extraDays ?? 0
    let used = opening?.workYearStart === year.from ? opening.usedDays : 0, planned = 0
    for (const [date, share] of facts.taken) {
      if (date < year.from || date > year.to) continue
      if (date <= today) used += share
      else planned += share
    }
    const entitledDays = baseDays + extraDays + carry, remaining = entitledDays - used - planned
    if (year.from >= last.from) return { ...result, state: "READY", workYear: year, baseDays, extraDays, carryDays: round(carry),
      entitledDays: round(entitledDays), usedDays: round(used), plannedDays: round(planned), remainingDays: round(remaining) }
    carry = remaining
    year = leaveWorkYear(facts.hireDate, addDateKeyDays(year.to, 1))!
  }
  return empty
}

/** Days due on the last working day in one number; below zero — taken ahead. Null — not known. */
export const leaveDueOf = (left: { years: ReadonlyArray<{ left: number }>; overdrawn: number } | null) => left && round(left.years.reduce((sum, year) => sum + year.left, 0) - left.overdrawn)

/** A work year and the leave of it that is not used, when the person leaves. `months` — whole ones worked in it; `spare` — the days after them. */
export type LeaveYearLeft = LeaveWorkYear & { months: number; spare: number; earned: number; left: number }
const DAY_PARTS = 10_000
/**
 * The unused leave of every work year on the last working day: the pay for it is taxed by the work year it is of
 * (src/lib/mtm/final-settlement.ts). A year that is over gives its whole norm; the last one — a twelfth of it for every
 * whole month worked, the days after the last whole month are named and not counted. What was used goes to the oldest year
 * first. Null — the hire date, or what was used before LeadDrive, is not written.
 *
 * What is left from the time before the opening has no years of its own there: it is laid out over the years right before
 * it, each up to its norm.
 */
export function leaveYearsLeft(facts: LeaveFacts, lastDay: string): { years: LeaveYearLeft[]; overdrawn: number } | null {
  if (!facts.hireDate || !isDateKey(facts.hireDate) || !isDateKey(lastDay) || lastDay < facts.hireDate || leaveOpeningNeeded(facts)) return null
  const opening = openingOf(facts), end = addDateKeyDays(lastDay, 1), parts = (value: number) => Math.round(value * DAY_PARTS)
  const normOf = (year: LeaveWorkYear) => { const entitlement = inForce(facts.entitlements, year); return (entitlement?.baseDays ?? inForce(facts.norms, year)?.days ?? DEFAULT_LEAVE_NORM_DAYS) + (entitlement?.extraDays ?? 0) }
  const years: LeaveYearLeft[] = [], first = leaveWorkYear(facts.hireDate, opening?.workYearStart ?? facts.hireDate)!
  let used = parts((opening?.usedDays ?? 0) + Math.max(0, -(opening?.carryDays ?? 0))), carry = parts(Math.max(0, opening?.carryDays ?? 0))
  for (let from = first.from; carry > 0 && from > facts.hireDate; ) {
    const before = leaveWorkYear(facts.hireDate, addDateKeyDays(from, -1))!
    const share = Math.min(carry, parts(normOf(before))) || carry
    years.unshift({ ...before, months: 12, spare: 0, earned: share / DAY_PARTS, left: share / DAY_PARTS })
    carry -= share; from = before.from
  }
  for (let year = first, guard = 0; year.from <= lastDay && guard < MAX_WORK_YEARS; guard += 1) {
    let months = 0
    while (months < 12 && addLeaveMonths(year.from, months + 1) <= end) months += 1
    const until = addLeaveMonths(year.from, months), earned = parts(normOf(year) * months / 12) / DAY_PARTS
    years.push({ ...year, months, spare: months === 12 ? 0 : Math.round((Date.parse(end) - Date.parse(until)) / 86_400_000), earned, left: earned })
    year = leaveWorkYear(facts.hireDate, addDateKeyDays(year.to, 1))!
  }
  // More was written as left over than the years before could give: it belongs to the first of them.
  if (carry > 0) { years[0].earned += carry / DAY_PARTS; years[0].left += carry / DAY_PARTS }
  for (const [date, share] of facts.taken) if (date >= first.from && date <= lastDay) used += parts(share)
  for (const year of years) {
    const taken = Math.min(Math.max(0, used), parts(year.left))
    year.left = (parts(year.left) - taken) / DAY_PARTS; used -= taken
  }
  return { years, overdrawn: Math.max(0, used) / DAY_PARTS }
}
