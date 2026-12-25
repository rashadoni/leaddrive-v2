/**
 * Personnel → «Son haqq-hesab»: what a person who leaves is paid (owner 2026-12-25, step 2 of
 * docs/module-plans/hr-pay-and-orders.md; the rules are the answers he brought that day, written out there with what is
 * still open). The store is employment-exits-store.ts, the screen — attendance-employee-settlement.tsx.
 *
 * Each payment is counted by a rule of its own and is never mixed with another:
 *  - the last month — the monthly salary by the working days of the month;
 *  - unused leave — the average of the full calendar months among the twelve before the month of leaving, over 30,4 a day,
 *    for the days of every work year apart;
 *  - a cut of staff — severance by the years with this employer, and the part of the notice that was not given, if the
 *    person agreed to take it as money.
 *
 * Income tax and social insurance are counted apart for the salary and for the leave of each work year, each with its own
 * 200 AZN; severance and the pay instead of notice carry neither. The rates are of a year and of the private sector outside
 * oil and gas: for a year or a company they are not known for, nothing is withheld by the CRM and the accountant writes the
 * sum.
 *
 * What the rules leave open is asked, never filled with a zero: a person without one full month, a month whose salary is
 * not written, notice that was too short, leave taken ahead. Any line may be written by hand and then says so.
 *
 * Money is whole qəpik; what is between is kept exact and rounded once, where a line is paid. Pure — the screen, the
 * server and the printed sheet count by the same functions.
 */
import { typedNumber } from "@/lib/clm/contract-documents"
import { addLeaveMonths, leaveWorkYear } from "@/lib/mtm/leave-year"
import { payField, payText, readPay, type Pay } from "@/lib/mtm/positions"

const DAY = 86_400_000
const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
const span = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)
const next = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + DAY).toISOString().slice(0, 10)
const lastOf = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10)
const monthBefore = (month: string, back: number) => addLeaveMonths(`${month}-01`, -back).slice(0, 7)

/** a × b ÷ c in whole numbers, half up: a sum of a million for a hundred days does not fit a double exactly. */
export function part(a: number, b: number, c: number): number {
  const over = BigInt(a) * BigInt(b), by = BigInt(c), two = BigInt(2)
  return Number((over * two + by) / (by * two))
}

// ── Rates ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Up to a sum, and the rate in hundredths of a percent on the part inside it; the last band has no end. */
type Band = readonly [upTo: number | null, rate: number]
export interface SettlementRates { income: readonly Band[]; social: readonly Band[]; unemployment: readonly Band[]; medical: readonly Band[]; exempt: number; exemptUpTo: number }
const REST = {
  social: [[20_000, 300], [null, 1000]], unemployment: [[null, 50]], medical: [[250_000, 200], [null, 50]], exempt: 20_000, exemptUpTo: 250_000,
} as const
/** By the year the money is paid. A year that is not here is the accountant's: rates are never carried over by a guess. */
export const SETTLEMENT_RATES: Readonly<Record<number, SettlementRates>> = {
  2026: { income: [[250_000, 300], [800_000, 1000], [null, 1400]], ...REST },
  2027: { income: [[250_000, 500], [800_000, 1000], [null, 1400]], ...REST },
}
export const ratesOf = (paidOn: string): SettlementRates | null => (isDay(paidOn) ? SETTLEMENT_RATES[Number(paidOn.slice(0, 4))] ?? null : null)
/** What the bands take of a sum, in ten-thousandths of a qəpik. */
function bands(cents: number, table: readonly Band[]): number {
  let taken = 0, from = 0
  for (const [upTo, rate] of table) {
    const inside = Math.min(cents, upTo ?? cents) - from
    if (inside <= 0) break
    taken += inside * rate; from = upTo ?? cents
  }
  return taken
}
const withheld = (cents: number, table: readonly Band[]) => part(bands(cents, table), 1, 10_000)
/** The income tax of one base; the 200 AZN go off only at the main job and while the base itself is within the limit. */
export const incomeTaxOf = (cents: number, rates: SettlementRates, mainJob: boolean) => withheld(mainJob && cents <= rates.exemptUpTo ? Math.max(0, cents - rates.exempt) : cents, rates.income)
export const socialOf = (cents: number, rates: SettlementRates) => withheld(cents, rates.social)
export const unemploymentOf = (cents: number, rates: SettlementRates) => withheld(cents, rates.unemployment)
export const medicalOf = (cents: number, rates: SettlementRates) => withheld(cents, rates.medical)

// ── A cut of staff ───────────────────────────────────────────────────────────────────────────────────────────

/** By the years with this employer: the severance and the pay for a notice not given, in tenths of an average month, and the notice in weeks. */
export function cutTerms(years: number): { severance: number; notice: number; weeks: number } {
  if (years < 1) return { severance: 10, notice: 5, weeks: 2 }
  if (years < 5) return { severance: 14, notice: 9, weeks: 4 }
  if (years < 10) return { severance: 17, notice: 14, weeks: 6 }
  return { severance: 20, notice: 20, weeks: 9 }
}
export interface SettlementCase { reason: string; hiredOn: string; lastDay: string; noticeOn: string | null }
/** The notice of a cut: how many days it had to be, and how many of them were not given. Null — not a cut. */
export function noticeGap(exit: SettlementCase): { due: number; given: number; left: number } | null {
  if (exit.reason !== "cut") return null
  const due = cutTerms(yearsWith(exit)).weeks * 7, given = exit.noticeOn ? Math.max(0, span(exit.noticeOn, exit.lastDay)) : 0
  return { due, given, left: Math.max(0, due - given) }
}
/** Whole years with the employer, the last day worked. */
export function yearsWith({ hiredOn, lastDay }: Pick<SettlementCase, "hiredOn" | "lastDay">): number {
  let years = 0
  while (years < 80 && addLeaveMonths(hiredOn, (years + 1) * 12) <= next(lastDay)) years += 1
  return years
}

// ── What it is counted from ──────────────────────────────────────────────────────────────────────────────────

/** `skip` — the month is not counted: not a full one, or replaced by the rule. */
export interface SettlementMonth { month: string; cents: number | null; skip: boolean }
/** `from` — the first day of the work year the days are of. */
export interface SettlementLeave { from: string; to: string; days: number | null }
export interface SettlementExtra { name: string; cents: number | null; taxed: boolean }
export interface SettlementHeld { name: string; cents: number | null }
export const HAND_LINES = ["salary", "severance", "notice", "overused", "incomeTax", "social", "unemployment", "medical"] as const
export type HandLine = (typeof HAND_LINES)[number]
export interface SettlementInput {
  salary: number | null
  monthDays: number | null
  workedDays: number | null
  months: SettlementMonth[]
  /** Typed when there is no full month to count an average day from. */
  daily: number | null
  leave: SettlementLeave[]
  /** Leave taken ahead: the company may hold the money back, and does not have to. */
  overusedDays: number | null
  overusedHeld: boolean | null
  /** The average month of a severance: not the average of the leave. */
  average: number | null
  noticePaid: boolean | null
  extra: SettlementExtra[]
  held: SettlementHeld[]
  paidOn: string
  mainJob: boolean
  /** `private` — the private sector outside oil and gas; `hand` — the accountant writes what is withheld. */
  taxes: "private" | "hand"
  hand: Partial<Record<HandLine, number>>
}

export const SETTLEMENT_ROWS_MAX = 10
export const SETTLEMENT_NAME_MAX = 80
export const SETTLEMENT_MONTHS = 12
const LEAVE_YEARS_MAX = 40
/** Ten thousandths of a day: a third of a day is written as 0,3333 and counted as written. */
const DAY_PARTS = 10_000

export type SettlementProblem = { field: string; what: "required" | "number" | "range" | "date" | "long" | "order" | "many" }
const text = (value: unknown) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim() : "")

/** What the form holds or sent. Everything readable is read; what is wrong or missing is named, in the order of the form. */
export function readSettlementInput(raw: unknown, exit: SettlementCase, currency: string): { input: SettlementInput; problems: SettlementProblem[] } {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const problems: SettlementProblem[] = [], bad = (field: string, what: SettlementProblem["what"]) => { problems.push({ field, what }) }
  const list = (value: unknown, field: string, most: number) => { const rows = Array.isArray(value) ? value : []; if (rows.length > most) bad(field, "many"); return rows.slice(0, most).map((one) => (one && typeof one === "object" ? (one as Record<string, unknown>) : {})) }
  const sum = (value: unknown, field: string, required: boolean): number | null => {
    const read = readPay(value)
    if (!read.ok) { bad(field, read.problem); return null }
    if (read.cents === null && required) bad(field, "required")
    return read.cents
  }
  const days = (value: unknown, field: string, most: number, required = true): number | null => {
    const typed = typeof value === "number" ? value : typeof value === "string" ? typedNumber(value) : null
    if (typed === null) { if (required) bad(field, "required"); return null }
    if (!Number.isFinite(typed)) { bad(field, "number"); return null }
    if (typed < 0 || typed > most) { bad(field, "range"); return null }
    return Math.round(typed * DAY_PARTS) / DAY_PARTS
  }
  const salary = sum(r.salary, "salary", true), monthDays = days(r.monthDays, "monthDays", 31), workedDays = days(r.workedDays, "workedDays", 31)
  if (monthDays === 0) bad("monthDays", "range")
  if (monthDays !== null && workedDays !== null && workedDays > monthDays) bad("workedDays", "order")
  const leave = list(r.leave, "leave", LEAVE_YEARS_MAX).flatMap((one, index): SettlementLeave[] => (isDay(one.from) && isDay(one.to) ? [{ from: one.from, to: one.to, days: days(one.days, `leave.${index}`, 400) }] : []))
  const paysLeave = leave.some((one) => one.days === null || one.days > 0), overusedDays = days(r.overusedDays, "overusedDays", 400, false), overused = (overusedDays ?? 0) > 0
  const overusedHeld = typeof r.overusedHeld === "boolean" ? r.overusedHeld : null
  // The average is asked for only where something is counted from it.
  const averages = paysLeave || overused
  const months = list(r.months, "months", SETTLEMENT_MONTHS).flatMap((one): SettlementMonth[] => {
    if (typeof one.month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(one.month)) return []
    const skip = one.skip === true
    return [{ month: one.month, cents: skip ? null : sum(one.cents, `months.${one.month}`, averages), skip }]
  })
  const daily = sum(r.daily, "daily", averages && !months.some((one) => !one.skip))
  if (overused && overusedHeld === null) bad("overusedHeld", "required")
  const gap = noticeGap(exit), average = gap ? sum(r.average, "average", true) : null, noticePaid = gap && gap.left > 0 && typeof r.noticePaid === "boolean" ? r.noticePaid : null
  if (gap && gap.left > 0 && noticePaid === null) bad("noticePaid", "required")
  const named = (one: Record<string, unknown>, field: string) => { const name = text(one.name); if (!name) bad(`${field}.name`, "required"); else if (name.length > SETTLEMENT_NAME_MAX) bad(`${field}.name`, "long"); return { name: name.slice(0, SETTLEMENT_NAME_MAX), cents: sum(one.cents, `${field}.cents`, true) } }
  const extra = list(r.extra, "extra", SETTLEMENT_ROWS_MAX).map((one, index) => ({ ...named(one, `extra.${index}`), taxed: one.taxed !== false }))
  const held = list(r.held, "held", SETTLEMENT_ROWS_MAX).map((one, index) => named(one, `held.${index}`))
  const paidOn = isDay(r.paidOn) ? r.paidOn : ""
  if (!paidOn) bad("paidOn", r.paidOn ? "date" : "required")
  else if (Math.abs(span(exit.lastDay, paidOn)) > 366) bad("paidOn", "range")
  const typed = r.hand && typeof r.hand === "object" ? (r.hand as Record<string, unknown>) : {}, hand: SettlementInput["hand"] = {}
  // The rates are the CRM's only in manats, for a year it knows and a company they are written for.
  const taxes = r.taxes === "hand" || currency !== "AZN" || (paidOn && !ratesOf(paidOn)) ? "hand" as const : "private" as const
  for (const line of HAND_LINES) {
    const tax = line === "incomeTax" || line === "social" || line === "unemployment" || line === "medical"
    if (typed[line] === undefined && !(tax && taxes === "hand")) continue
    const cents = sum(typed[line] ?? null, `hand.${line}`, true)
    if (cents !== null) hand[line] = cents
  }
  return { input: { salary, monthDays, workedDays, months, daily, leave, overusedDays, overusedHeld, average, noticePaid, extra, held, paidOn, mainJob: r.mainJob !== false, taxes, hand }, problems }
}

// ── The sums ─────────────────────────────────────────────────────────────────────────────────────────────────

/** How a line came out, in numbers: the screen and the paper each say it in their own words. */
export type SettlementHow =
  | { kind: "salary"; salary: number; worked: number; of: number }
  | { kind: "leave"; days: number; daily: number; /** The average month it is counted from: the day alone, rounded, would not give the sum back. */ monthly: number | null; from: string; to: string }
  | { kind: "overused"; days: number; daily: number; monthly: number | null }
  | { kind: "severance"; times: number; average: number }
  | { kind: "notice"; times: number; average: number; left: number; due: number }
export type SettlementSection = "paid" | "withheld" | "held"
export interface SettlementLine {
  key: string
  section: SettlementSection
  /** A line of the accountant's own. */
  name: string | null
  /** Null — something it is counted from is not known yet. */
  cents: number | null
  how: SettlementHow | null
  hand: boolean
}
/** What the accountant should look at: the rules are open there, or a number is not one the CRM can stand for. */
export type SettlementNote = "averageUnknown" | "medicalTogether" | "severanceAverage" | "yearUnknown" | "taxesByHand" | "belowZero" | "overLimit"
export interface SettlementResult {
  /** The average month and day of the leave; null — no full month and no day typed. */
  average: { months: number; monthly: number | null; daily: number } | null
  lines: SettlementLine[]
  gross: number | null
  withheld: number | null
  net: number | null
  notes: SettlementNote[]
}
/** The share of a wage the company may hold back by itself, in hundredths of a percent. */
const HOLD_LIMIT = 2000

export function calculateSettlement(input: SettlementInput, exit: SettlementCase): SettlementResult {
  const lines: SettlementLine[] = [], notes = new Set<SettlementNote>()
  const put = (key: string, section: SettlementSection, cents: number | null, how: SettlementHow | null = null, name: string | null = null) => {
    const typed = (HAND_LINES as readonly string[]).includes(key) ? input.hand[key as HandLine] : undefined, value = typed ?? cents
    lines.push({ key, section, name, cents: value, how: typed === undefined ? how : null, hand: typed !== undefined })
    return value
  }
  // The average keeps its fraction: earned over the months over 30,4, or the day somebody typed.
  const counted = input.months.filter((one) => !one.skip), known = counted.every((one) => one.cents !== null), earned = counted.reduce((sum, one) => sum + (one.cents ?? 0), 0)
  const rate: { sum: number; by: number } | null = counted.length ? (known ? { sum: earned, by: counted.length * 304 } : null) : input.daily !== null ? { sum: input.daily, by: 10 } : null
  const forDays = (days: number) => (rate ? part(rate.sum, Math.round(days * DAY_PARTS), (rate.by * DAY_PARTS) / 10) : null)
  const average = rate ? { months: counted.length, monthly: counted.length ? part(earned, 1, counted.length) : null, daily: part(rate.sum, 10, rate.by) } : null

  const salary = put("salary", "paid", input.salary !== null && input.workedDays !== null && input.monthDays ? part(input.salary, Math.round(input.workedDays * DAY_PARTS), Math.round(input.monthDays * DAY_PARTS)) : null,
    input.salary !== null && input.workedDays !== null && input.monthDays ? { kind: "salary", salary: input.salary, worked: input.workedDays, of: input.monthDays } : null)
  const extras = input.extra.map((one, index) => ({ ...one, key: `extra.${index}` }))
  const taxedExtra = extras.filter((one) => one.taxed).map((one) => put(one.key, "paid", one.cents, null, one.name))
  const leave = input.leave.filter((one) => one.days === null || one.days > 0).map((one) => put(`leave.${one.from}`, "paid", one.days === null ? null : forDays(one.days), one.days !== null && average ? { kind: "leave", days: one.days, daily: average.daily, monthly: average.monthly, from: one.from, to: one.to } : null))
  if ((leave.length || (input.overusedDays ?? 0) > 0) && !average) notes.add("averageUnknown")
  const free: Array<number | null> = [], gap = noticeGap(exit)
  if (gap) {
    const terms = cutTerms(yearsWith(exit)), { average: month } = input
    notes.add("severanceAverage")
    free.push(put("severance", "paid", month === null ? null : part(month, terms.severance, 10), month === null ? null : { kind: "severance", times: terms.severance / 10, average: month }))
    if (gap.left > 0 && input.noticePaid) free.push(put("notice", "paid", month === null ? null : part(month, terms.notice * gap.left, 10 * gap.due), month === null ? null : { kind: "notice", times: terms.notice / 10, average: month, left: gap.left, due: gap.due }))
  }
  free.push(...extras.filter((one) => !one.taxed).map((one) => put(one.key, "paid", one.cents, null, one.name)))

  const total = (values: ReadonlyArray<number | null>) => (values.some((one) => one === null) ? null : (values as number[]).reduce((sum, one) => sum + one, 0))
  const wage = total([salary, ...taxedExtra]), taxable = total([wage, ...leave]), gross = total([taxable, ...free]), rates = ratesOf(input.paidOn)
  const own = input.taxes === "private" && rates !== null
  if (input.paidOn && !rates) notes.add("yearUnknown")
  if (!own) notes.add("taxesByHand")
  const bases = [wage, ...leave], each = (count: (cents: number) => number) => (own ? total(bases.map((one) => (one === null ? null : count(one)))) : null)
  const taken = [
    put("incomeTax", "withheld", each((cents) => incomeTaxOf(cents, rates!, input.mainJob))), put("social", "withheld", each((cents) => socialOf(cents, rates!))),
    put("unemployment", "withheld", own && taxable !== null ? withheld(taxable, rates!.unemployment) : null), put("medical", "withheld", own && taxable !== null ? withheld(taxable, rates!.medical) : null),
  ]
  // Whether the limit of the medical insurance is one for the month or one for every work year, no source says.
  if (own && taxable !== null && taxable > 250_000 && leave.length && input.hand.medical === undefined) notes.add("medicalTogether")
  const back: Array<number | null> = []
  if ((input.overusedDays ?? 0) > 0 && input.overusedHeld) {
    const cents = put("overused", "held", forDays(input.overusedDays!), average ? { kind: "overused", days: input.overusedDays!, daily: average.daily, monthly: average.monthly } : null), wages = total([wage, ...taken.map((one) => (one === null ? null : -one))])
    back.push(cents)
    if (cents !== null && wages !== null && cents * 10_000 > wages * HOLD_LIMIT) notes.add("overLimit")
  }
  back.push(...input.held.map((one, index) => put(`held.${index}`, "held", one.cents, null, one.name)))
  const off = total(taken), kept = total(back), net = gross === null || off === null || kept === null ? null : gross - off - kept
  if (net !== null && net < 0) notes.add("belowZero")
  return { average, lines, gross, withheld: off, net, notes: [...notes] }
}

// ── What the CRM already knows ───────────────────────────────────────────────────────────────────────────────

export interface SettlementKnown {
  exit: SettlementCase
  currency: string
  /** Oldest first, each until the next. */
  salaries: ReadonlyArray<{ from: string; pay: Pay }>
  /** Standing in for somebody: a sum a month between two days. */
  additions: ReadonlyArray<{ from: string; to: string; pay: Pay }>
  bonuses: ReadonlyArray<{ month: string; number: string; cents: number }>
  /** The company's working day, for the months before the last one. */
  works: (day: string) => boolean
  /** Of the last month, by the timesheet: its working days and those the person works till the last day. */
  last: { monthDays: number; workedDays: number }
  /** Null — what was used before LeadDrive is not written. */
  leave: { years: ReadonlyArray<{ from: string; to: string; left: number }>; overdrawn: number } | null
}
/** The salary and the additions of a month by its working days; null — on some working day no salary is written. */
export function monthPay(month: string, known: Pick<SettlementKnown, "salaries" | "additions" | "currency" | "works">, from = `${month}-01`, to = lastOf(month)): { salary: number; addition: number } | null {
  let days = 0, salary = 0, addition = 0
  for (let day = from; day <= to; day = next(day)) {
    if (!known.works(day)) continue
    const pay = known.salaries.filter((one) => one.from <= day).at(-1)?.pay
    if (!pay || pay.currency !== known.currency) return null
    days += 1; salary += pay.cents
    for (const one of known.additions) if (one.from <= day && one.to >= day && one.pay.currency === known.currency) addition += one.pay.cents
  }
  return days ? { salary: part(salary, 1, days), addition: part(addition, 1, days) } : null
}

/** The form as it opens: strings a person may change. */
export interface SettlementDraft {
  salary: string; monthDays: string; workedDays: string
  months: Array<{ month: string; cents: string; skip: boolean }>
  daily: string
  leave: Array<{ from: string; to: string; days: string }>
  overusedDays: string; overusedHeld: boolean | null
  average: string; noticePaid: boolean | null
  extra: Array<{ name: string; cents: string; taxed: boolean }>
  held: Array<{ name: string; cents: string }>
  paidOn: string; mainJob: boolean; taxes: "private" | "hand"
  hand: Partial<Record<HandLine, string>>
}
export const dayText = (days: number) => String(Math.round(days * DAY_PARTS) / DAY_PARTS).replace(".", ",")

/** The work year before this one, to be written by hand; null — the person had not come yet. */
export function earlierLeaveYear(hiredOn: string, from: string): SettlementDraft["leave"][number] | null {
  const before = new Date(Date.parse(`${from}T00:00:00Z`) - DAY).toISOString().slice(0, 10), year = from > hiredOn ? leaveWorkYear(hiredOn, before) : null
  return year && { ...year, days: "" }
}
/** Tax is taken from each work year apart, so days nobody knows are asked by the year, not as one number. */
function askedLeaveYears(exit: SettlementCase): SettlementDraft["leave"] {
  const last = leaveWorkYear(exit.hiredOn, exit.lastDay), before = last && earlierLeaveYear(exit.hiredOn, last.from)
  return last ? [...(before ? [before] : []), { ...last, days: "" }] : []
}

/** `names` — the words of the lines the CRM adds by itself, in the language of the paper. */
export function settlementDraft(known: SettlementKnown, names: { addition: string; bonus: (number: string) => string }): SettlementDraft {
  const { exit, last } = known, lastMonth = exit.lastDay.slice(0, 7), first = `${lastMonth}-01`, from = exit.hiredOn > first ? exit.hiredOn : first
  const now = monthPay(lastMonth, known, from, exit.lastDay) ?? monthPay(lastMonth, known, from)
  const months = Array.from({ length: SETTLEMENT_MONTHS }, (_, index) => monthBefore(lastMonth, SETTLEMENT_MONTHS - index)).filter((month) => lastOf(month) >= exit.hiredOn).map((month) => {
    // A month the person came in the middle of is not a full one.
    const skip = exit.hiredOn > `${month}-01`, pay = skip ? null : monthPay(month, known)
    return { month, cents: pay ? payField(pay.salary + pay.addition) : "", skip }
  })
  const before = [1, 2].map((back) => monthPay(monthBefore(lastMonth, back), known)), full = [1, 2].every((back) => exit.hiredOn <= `${monthBefore(lastMonth, back)}-01`)
  const average = full && before[0] && before[1] ? part(before.reduce((sum, one) => sum + one!.salary + one!.addition, 0), 1, 2) : null
  const bonuses = known.bonuses.filter((one) => one.month === lastMonth).slice(0, SETTLEMENT_ROWS_MAX - 1)
  const addition = now?.addition && last.monthDays ? part(now.addition, Math.round(last.workedDays * DAY_PARTS), last.monthDays * DAY_PARTS) : 0
  return {
    salary: payField(now ? now.salary : null), monthDays: last.monthDays ? String(last.monthDays) : "", workedDays: last.monthDays ? dayText(last.workedDays) : "", months, daily: "",
    // Not known is an empty field for the last two work years, and they are asked for.
    leave: known.leave ? known.leave.years.filter((one) => one.left > 0).map((one) => ({ from: one.from, to: one.to, days: dayText(one.left) })) : askedLeaveYears(exit),
    overusedDays: known.leave && known.leave.overdrawn > 0 ? dayText(known.leave.overdrawn) : "", overusedHeld: null, average: payField(average), noticePaid: null,
    extra: [...(addition ? [{ name: names.addition, cents: payField(addition), taxed: true }] : []), ...bonuses.map((one) => ({ name: names.bonus(one.number), cents: payField(one.cents), taxed: true }))],
    held: [], paidOn: exit.lastDay, mainJob: true, taxes: "private", hand: {},
  }
}

/** A kept calculation: the form it was made with, the form as the CRM filled it in that day, and what came out. */
export interface SettlementSaved { v: 1; currency: string; draft: SettlementDraft; from: SettlementDraft; result: SettlementResult }
export function readSettlementSaved(value: unknown): SettlementSaved | null {
  const r = value && typeof value === "object" ? (value as Partial<SettlementSaved>) : null
  return r && r.v === 1 && typeof r.currency === "string" && r.draft && r.result && Array.isArray(r.result.lines) && typeof r.result.net === "number" ? (r as SettlementSaved) : null
}
/** The form as the store keeps it: what was read of it, and nothing else the request carried. */
export function keptDraft(input: SettlementInput): SettlementDraft {
  const days = (value: number | null) => (value === null ? "" : dayText(value))
  return {
    salary: payField(input.salary), monthDays: days(input.monthDays), workedDays: days(input.workedDays), months: input.months.map((one) => ({ month: one.month, cents: payField(one.cents), skip: one.skip })), daily: payField(input.daily),
    leave: input.leave.map((one) => ({ from: one.from, to: one.to, days: days(one.days) })), overusedDays: days(input.overusedDays), overusedHeld: input.overusedHeld, average: payField(input.average), noticePaid: input.noticePaid,
    extra: input.extra.map((one) => ({ name: one.name, cents: payField(one.cents), taxed: one.taxed })), held: input.held.map((one) => ({ name: one.name, cents: payField(one.cents) })),
    paidOn: input.paidOn, mainJob: input.mainJob, taxes: input.taxes, hand: Object.fromEntries(Object.entries(input.hand).map(([line, cents]) => [line, payField(cents!)])),
  }
}

// ── On the paper ─────────────────────────────────────────────────────────────────────────────────────────────

const AZ_LINES: Record<HandLine, string> = {
  salary: "Son ayın əmək haqqı", severance: "İşdənçıxarma müavinəti", notice: "Xəbərdarlıq müddətinin əvəzi", overused: "Artıq istifadə olunmuş məzuniyyət",
  incomeTax: "Gəlir vergisi", social: "Məcburi dövlət sosial sığorta", unemployment: "İşsizlikdən sığorta", medical: "İcbari tibbi sığorta",
}
const dotted = (day: string) => `${day.slice(8)}.${day.slice(5, 7)}.${day.slice(0, 4)}`
function azHow(how: SettlementHow | null): string {
  if (!how) return ""
  if (how.kind === "salary") return `${payText(how.salary)} ÷ ${dayText(how.of)} × ${dayText(how.worked)} gün`
  if (how.kind === "leave" || how.kind === "overused") return `${dayText(how.days)} gün × ${how.monthly === null ? payText(how.daily) : `${payText(how.monthly)} ÷ 30,4`}`
  const times = `${String(how.times).replace(".", ",")} × ${payText(how.average)}`
  return how.kind === "severance" ? times : `${times} × ${how.left} ÷ ${how.due} gün`
}
export interface SettlementPaperLine { label: string; how: string; sum: string; strong: boolean }
/** The saved calculation as the sheet prints it, in Azerbaijani like the sheet itself. */
export function settlementPaper(saved: Pick<SettlementSaved, "currency" | "draft" | "result">): { lines: SettlementPaperLine[]; note: string } {
  const { result, currency, draft } = saved, lines: SettlementPaperLine[] = [], sum = (cents: number | null) => (cents === null ? "______" : payText(cents))
  const add = (label: string, cents: number | null, how = "", strong = false) => lines.push({ label, how, sum: sum(cents), strong })
  const label = (line: SettlementLine) => line.name ?? (line.key.startsWith("leave.") ? `Məzuniyyət${line.how?.kind === "leave" ? `, ${dotted(line.how.from)} – ${dotted(line.how.to)}` : ""}` : AZ_LINES[line.key as HandLine] ?? line.key)
  const of = (section: SettlementSection) => result.lines.filter((line) => line.section === section)
  for (const line of of("paid")) add(label(line), line.cents, line.hand ? "əl ilə yazılıb" : azHow(line.how))
  add("Cəmi hesablanıb", result.gross, "", true)
  for (const line of of("withheld")) add(label(line), line.cents, line.hand ? "əl ilə yazılıb" : "")
  add("Cəmi tutulub", result.withheld, "", true)
  for (const line of of("held")) add(label(line), line.cents, line.hand ? "əl ilə yazılıb" : azHow(line.how))
  add(`Ödəniləcək, ${currency}`, result.net, "", true)
  const parts = [
    result.average && of("paid").some((line) => line.key.startsWith("leave.")) ? `Orta gündəlik əmək haqqı ${payText(result.average.daily)}${result.average.monthly !== null ? `: ${result.average.months} tam ayın ortası ${payText(result.average.monthly)} ÷ 30,4` : " (əl ilə yazılıb)"}.` : "",
    result.notes.includes("severanceAverage") ? "Müavinət üçün orta aylıq əmək haqqı mühasib tərəfindən yoxlanılmalıdır." : "",
    result.notes.includes("taxesByHand") ? "Tutulmaları mühasib yazıb." : `Tutulmalar ${draft.paidOn.slice(0, 4)} il üzrədir: özəl qeyri-neft-qaz sektoru${draft.mainJob ? ", əsas iş yeri" : ", əlavə iş yeri"}.`,
    "Hesablama ödənişdən əvvəl mühasib tərəfindən yoxlanılmalıdır.",
  ]
  return { lines, note: parts.filter(Boolean).join(" ") }
}
