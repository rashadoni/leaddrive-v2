/**
 * Personnel → «Əmək haqqı»: a month of pay (owner 2026-12-25 — «Давай, шаг 3», the mock — «Давай, делай по макету»; step 3
 * of docs/module-plans/hr-pay-and-orders.md, docs/mockups/personnel-payroll). The rules are payroll-rules.ts, the store is
 * payroll-store.ts.
 *
 * The month is not a form to fill in. What the CRM knows it lays down itself — the days of the timesheet, the salary in
 * force, a signed bonus, a trip, alimony —, and what it cannot know it asks, one question at a time (`questionsOf`): has the
 * doctor's paper come, were those hours overtime, was the leave paid before it began. An answer holds for the days or
 * minutes it was given for: the timesheet changes, and the question is asked again. Any sum may be written by hand instead,
 * and then says so.
 *
 * A mistake in an approved month is not added to a new salary: that month is counted again by its own rates, and only the
 * difference is paid later, once (`adjustmentOf`).
 *
 * Money is whole qəpik. Pure — the screen, the server and the printed slip count by the same functions.
 */
import { medicalOf, part, socialOf, unemploymentOf, type SettlementRates } from "@/lib/mtm/final-settlement"
import {
  alimonyOf, employerCost, HELD_LIMITS, LEAVE_FLOOR_FROM, leaveDue, NIGHT_RATES, nightPay, offdayPay, overtimePay, payrollRates, payrollTax, sickPay, tripPay,
  type EmployerCost, type LeaveDue, type LeavePart, type NightRate, type Relief, type SickRefusal,
} from "@/lib/mtm/payroll-rules"
import { readPay } from "@/lib/mtm/positions"

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const line = (value: unknown) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim() : "")
const whole = (value: unknown, from: number, to: number): number | null => (typeof value === "number" && Number.isInteger(value) && value >= from && value <= to ? value : null)

export const isPayMonth = (value: unknown): value is string => typeof value === "string" && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value)
export const payMonthEnd = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10)
export const payMonthAfter = (month: string, by: number) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1)).toISOString().slice(0, 7)

// ── What the company sets once ───────────────────────────────────────────────────────────────────────────────

export interface PayrollRules {
  /** `private` — the CRM withholds by the rates of the year; `hand` — the accountant writes the four sums. Null — not asked yet. */
  sector: "private" | "hand" | null
  payDay: number
  /** The pay day is in the month after the one that is paid. */
  payNext: boolean
  /** Null — no advance. */
  advanceDay: number | null
  advancePercent: number
}
export const DEFAULT_PAYROLL_RULES: PayrollRules = { sector: null, payDay: 5, payNext: true, advanceDay: null, advancePercent: 40 }
/** A stored or a sent value; what does not read stays as it was. */
export function readPayrollRules(value: unknown, was: PayrollRules = DEFAULT_PAYROLL_RULES): PayrollRules {
  const r = record(value)
  return {
    sector: r.sector === "private" || r.sector === "hand" ? r.sector : was.sector,
    payDay: whole(r.payDay, 1, 28) ?? was.payDay, payNext: typeof r.payNext === "boolean" ? r.payNext : was.payNext,
    advanceDay: r.advanceDay === null ? null : whole(r.advanceDay, 1, 28) ?? was.advanceDay, advancePercent: whole(r.advancePercent, 1, 90) ?? was.advancePercent,
  }
}
export const payDayOf = (month: string, rules: Pick<PayrollRules, "payDay" | "payNext">) => `${payMonthAfter(month, rules.payNext ? 1 : 0)}-${String(rules.payDay).padStart(2, "0")}`
/** The rates are the CRM's only in manats, in a private company, for a year it knows. */
export const ownRates = (rules: Pick<PayrollRules, "sector">, currency: string, month: string): SettlementRates | null => (rules.sector === "private" && currency === "AZN" ? payrollRates(month) : null)

// ── What is known of one person's month ──────────────────────────────────────────────────────────────────────

export interface PaySpan { from: string; to: string }
/** Held back from every pay until taken off. A share for alimony, a sum for the rest; neither — each month asks for it. */
export const HELD_KINDS = ["alimony", "debt", "other"] as const
export interface PayrollHeld { id: string; kind: (typeof HELD_KINDS)[number]; name: string; cents: number | null; percent: number | null }
export const PAYROLL_HELD_MAX = 10
export interface PayrollFacts {
  month: string
  mainJob: boolean
  relief: Relief
  /** A month's salary, weighed by the working days when it changed in the month; null — none is written. */
  salary: number | null
  salaryChanged: boolean
  /** A sum a month for standing in for somebody. */
  addition: number
  monthDays: number
  /** Working days worked, with the days of a trip and those still ahead. */
  workedDays: number
  ahead: number
  /** The working minutes of the month by the schedule, and of them those the person was not on leave or ill. */
  norm: number
  ownNorm: number
  /** Worked on working days, without what is over the schedule. */
  workedMinutes: number
  /** Working days without a mark and without a reason. */
  absent: string[]
  /** The person has marked nothing the whole month: nobody marks here, or marks elsewhere. */
  noMarks: boolean
  unpaidDays: number
  /**
   * `monthly` — the average of the full months before the leave, by the salaries and bonuses on file. `parts` — each leave of
   * the month with what the salary of its first day is compared by; months frozen before 2026-12-28 were kept without them.
   */
  leave: { spans: PaySpan[]; days: number; whole: number; monthly: number | null; parts?: LeavePart[] } | null
  /** One illness, or several: `companyDays` are the first fourteen of each that fall in this month. */
  sick: { spans: PaySpan[]; start: string; days: number; companyDays: number; /** Earned in the four quarters, when the CRM knows them all. */ earned: number | null; quarterDays: number; quarters: PaySpan; /** Of them, days of earlier illness. */ excluded: number; /** Six months of the record are certain: the person has worked here longer. */ record: boolean } | null
  /** Paid absence of another kind: studies, a public duty, a medical examination. */
  other: { spans: PaySpan[]; days: number } | null
  /** `earned` — in the two calendar months before, by the salaries on file; null — the person had not worked them. */
  trip: { spans: PaySpan[]; days: number; earned: number | null; workDays: number } | null
  /** Over the schedule; `agreed` — of them, by an approved request. */
  overtime: { minutes: number; agreed: number }
  offday: { minutes: number; dates: string[] }
  /** Worked between 22:00 and 06:00. */
  night: { minutes: number }
  bonuses: Array<{ number: string; cents: number }>
  held: PayrollHeld[]
  /** Paid already as the advance of this month. */
  advance: { cents: number; on: string } | null
}
/** Minutes nobody agreed to are not asked about until there are this many. */
export const MINUTES_ASKED_FROM = 30

// ── What was answered ────────────────────────────────────────────────────────────────────────────────────────

export const TAX_LINES = ["incomeTax", "social", "unemployment", "medical"] as const
export type TaxLine = (typeof TAX_LINES)[number]
export const WITHHELD = ["all", "income", "none"] as const
/** What a line written by hand is taken from: the tax and the insurance, the tax alone, nothing. */
export type Withheld = (typeof WITHHELD)[number]
/** `rule` — counted; `none` — not paid; `hand` — the sum somebody wrote. */
export type Priced = { of: number; by: "rule" | "none" } | { of: number; by: "hand"; cents: number }
export interface Adjustment { /** The approved month that was counted again. */ month: string; gross: number; incomeTax: number; social: number; unemployment: number; medical: number; net: number; /** The company's own part of the insurance of that month. */ employer: EmployerCost }
/**
 * `given` — paid before the leave began; null — with the salary. `last` — the monthly pay of the contract when the leave
 * began, where it is not the salary on file: lasting additions and bonuses belong to it, a bonus given once does not.
 * `cents` — the leave of the month written as a sum, where there is nothing to compare by.
 */
export type LeaveAnswer = { of: number; given: number | null } & ({ monthly: number; last?: number } | { cents: number })
/** `of` — the days, or the minutes, the answer was given for. */
export interface PayrollAnswers {
  absent?: { of: number; paid: boolean }
  leave?: LeaveAnswer
  /** `none` — no paper yet, or less than six months of the record. */
  sick?: Priced & { earned?: number; excluded?: number }
  other?: { of: number; cents: number }
  /** Written instead of the counted average. */
  trip?: { of: number; cents: number }
  overtime?: Priced
  offday?: Priced
  night?: Priced & { rate?: NightRate }
  held?: Record<string, number>
  extra?: Array<{ name: string; cents: number; withheld: Withheld }>
  off?: Array<{ name: string; cents: number }>
  given?: Array<{ name: string; cents: number }>
  hand?: Partial<Record<TaxLine, number>>
  adjust?: Adjustment[]
  /** Answers about an approved month that came after it — the doctor's paper in January for a December —, by the month they are about. */
  later?: Record<string, PayrollAnswers>
}
/** An answer over what was answered before: one kind takes its place, the sums of the lines are kept side by side. */
export const mergeAnswers = (was: PayrollAnswers, next: Partial<PayrollAnswers>): PayrollAnswers => ({ ...was, ...next, ...(next.held ? { held: { ...was.held, ...next.held } } : {}), ...(next.hand ? { hand: { ...was.hand, ...next.hand } } : {}) })
export const PAYROLL_LINES_MAX = 10
export const PAYROLL_NAME_MAX = 80

export const QUESTION_KINDS = ["salary", "absent", "leave", "sick", "other", "overtime", "offday", "night", "held", "taxes"] as const
export type QuestionKind = (typeof QUESTION_KINDS)[number]
export interface PayrollQuestion { kind: QuestionKind; /** The line of `held` it is about. */ heldId?: string }

const asked = {
  absent: (f: PayrollFacts) => f.absent.length, leave: (f: PayrollFacts) => f.leave?.days ?? 0, sick: (f: PayrollFacts) => f.sick?.days ?? 0, other: (f: PayrollFacts) => f.other?.days ?? 0, trip: (f: PayrollFacts) => f.trip?.days ?? 0,
  overtime: (f: PayrollFacts) => (f.overtime.agreed > 0 || f.overtime.minutes >= MINUTES_ASKED_FROM ? f.overtime.minutes : 0), offday: (f: PayrollFacts) => f.offday.minutes, night: (f: PayrollFacts) => (f.night.minutes >= MINUTES_ASKED_FROM ? f.night.minutes : 0),
} as const
export type AskedKind = keyof typeof asked
/** How much there is to answer about; 0 — nothing to ask. */
export const askedOf = (kind: AskedKind, facts: PayrollFacts): number => asked[kind](facts)
const holds = (kind: AskedKind, facts: PayrollFacts, answers: PayrollAnswers) => askedOf(kind, facts) > 0 && answers[kind]?.of === askedOf(kind, facts) && (kind !== "leave" || leaveOf(facts, answers.leave!) !== null)
/** An answer about leave holds only while it gives a sum: a schedule or a salary taken away afterwards is asked about again. */
const leaveOf = (facts: PayrollFacts, answer: LeaveAnswer): LeaveDue | null => ("cents" in answer ? { cents: answer.cents, average: answer.cents, floor: null } : leaveByRule(facts, answer.monthly, answer.last))

/** What a person's month still waits for, in the order it is asked. The trip is not asked: it is counted and may be changed. */
export function questionsOf(facts: PayrollFacts, answers: PayrollAnswers, own: boolean): PayrollQuestion[] {
  const list: PayrollQuestion[] = facts.salary === null ? [{ kind: "salary" }] : []
  for (const kind of ["absent", "leave", "sick", "other", "overtime", "offday", "night"] as const) {
    if (!askedOf(kind, facts) || holds(kind, facts, answers)) continue
    // Days that are all the state's need no answer of the company.
    if (kind === "sick" && facts.sick!.companyDays === 0) continue
    list.push({ kind })
  }
  for (const one of facts.held) if (one.cents === null && one.percent === null && answers.held?.[one.id] === undefined) list.push({ kind: "held", heldId: one.id })
  if (!own && TAX_LINES.some((one) => answers.hand?.[one] === undefined)) list.push({ kind: "taxes" })
  return list
}
/** The answer many people may get at once: the one that asks nothing of anybody apart. Null — each is asked for himself. */
export function commonAnswer(kind: QuestionKind, facts: PayrollFacts): Partial<PayrollAnswers> | null {
  switch (kind) {
    case "absent": return { absent: { of: facts.absent.length, paid: false } }
    case "leave": return facts.leave && facts.leave.monthly !== null && leaveByRule(facts, facts.leave.monthly) ? { leave: { of: facts.leave.days, monthly: facts.leave.monthly, given: null } } : null
    case "sick": return facts.sick ? { sick: { of: facts.sick.days, by: "none" } } : null
    case "overtime": return { overtime: { of: facts.overtime.minutes, by: "none" } }
    case "offday": return { offday: { of: facts.offday.minutes, by: "rule" } }
    case "night": return { night: { of: facts.night.minutes, by: "rule", rate: 20 } }
    default: return null
  }
}

// ── What a rule gives ────────────────────────────────────────────────────────────────────────────────────────

/** The company's days of illness by the rule, from what was earned; a refusal says why the sum has to be written. */
export const sickByRule = (facts: PayrollFacts, earned: number, excluded: number): { cents: number; daily: number } | { refused: SickRefusal } | null =>
  (facts.sick && facts.salary !== null ? sickPay({ start: facts.sick.start, month: facts.month, salary: facts.salary, earned, quarterDays: facts.sick.quarterDays, excluded, companyDays: facts.sick.companyDays, monthDays: facts.sick.days }) : null)
/** The leaves of the month the rule reaches. */
const compared = (facts: PayrollFacts) => (facts.leave?.parts ?? []).filter((one) => one.from >= LEAVE_FLOOR_FROM)
/** The contract's monthly pay the month's leaves are compared by; null — not written, or not one and the same for all of them. */
export function leaveLast(facts: PayrollFacts): number | null {
  const known = [...new Set(compared(facts).filter((one) => one.workDays > 0).map((one) => one.last))]
  return known.length === 1 ? known[0] : null
}
/** What the comparison lacks: the month has no working day on the schedule, or no salary is written for the day a leave began. */
export function leaveLacks(facts: PayrollFacts): "norm" | "last" | null {
  const parts = compared(facts)
  return !parts.length ? null : facts.monthDays <= 0 ? "norm" : parts.some((one) => one.workDays > 0 && one.last === null) ? "last" : null
}
/** The leave of this month; `last` — the contract's monthly pay as somebody wrote it. Null — see `leaveLacks`. */
export function leaveByRule(facts: PayrollFacts, monthly: number, last?: number): LeaveDue | null {
  if (!facts.leave) return null
  const parts = facts.leave.parts ?? [{ from: "", days: facts.leave.days, workDays: 0, last: null }]
  return leaveDue(monthly, last === undefined ? parts : parts.map((one) => ({ ...one, last })), facts.monthDays)
}
export const overtimeByRule = (facts: PayrollFacts) => (facts.salary === null ? null : overtimePay(facts.salary, facts.overtime.minutes, facts.norm))
export const offdayByRule = (facts: PayrollFacts) => (facts.salary === null ? null : offdayPay(facts.salary, facts.offday.minutes, facts.workedMinutes, facts.ownNorm, facts.norm))
export const nightByRule = (facts: PayrollFacts, rate: NightRate) => (facts.salary === null ? null : nightPay(facts.salary, facts.night.minutes, rate, facts.norm))

// ── Reading an answer ────────────────────────────────────────────────────────────────────────────────────────

export type PayrollProblem = `${string}:${"required" | "number" | "range" | "long" | "many" | "stale" | SickRefusal}`
type Read<T> = { ok: true; value: T } | { ok: false; problem: PayrollProblem }
/** `zero` — nothing is a sum here as well. */
function money(value: unknown, field: string, zero = false): Read<number> {
  const read = readPay(value)
  if (!read.ok) return { ok: false, problem: `${field}:${read.problem}` }
  return read.cents === null || (read.cents === 0 && !zero) ? { ok: false, problem: `${field}:required` } : { ok: true, value: read.cents }
}
/**
 * One answer as the screen sends it, checked against what is asked now. Everything is read again here: the days and the
 * minutes are the timesheet's, and a sum by the rule is counted by the server.
 */
export function readPayrollAnswer(question: PayrollQuestion, raw: unknown, facts: PayrollFacts): Read<Partial<PayrollAnswers>> {
  const r = record(raw), kind = question.kind
  const fail = (problem: PayrollProblem): Read<Partial<PayrollAnswers>> => ({ ok: false, problem })
  if (kind === "salary") return fail("salary:required")
  if (kind === "held") {
    const cents = money(r.cents, "cents", true)
    return cents.ok ? { ok: true, value: { held: { [question.heldId ?? ""]: cents.value } } } : cents
  }
  if (kind === "taxes") {
    const hand: Partial<Record<TaxLine, number>> = {}
    for (const one of TAX_LINES) { const cents = money(r[one], one, true); if (!cents.ok) return cents; hand[one] = cents.value }
    return { ok: true, value: { hand } }
  }
  const of = askedOf(kind, facts)
  if (!of || r.of !== of) return fail(`${kind}:stale`)
  if (kind === "absent") return typeof r.paid === "boolean" ? { ok: true, value: { absent: { of, paid: r.paid } } } : fail("absent:required")
  if (kind === "leave") {
    const before = r.given === null || r.given === undefined ? { ok: true as const, value: null } : money(r.given, "given"), lacks = leaveLacks(facts)
    if (lacks === "norm") {
      const cents = money(r.cents, "cents")
      return !cents.ok ? cents : before.ok ? { ok: true, value: { leave: { of, cents: cents.value, given: before.value } } } : before
    }
    const monthly = money(r.monthly, "monthly")
    if (!monthly.ok) return monthly
    const typed = lacks !== "last" && (r.last === undefined || r.last === null || r.last === "") ? null : money(r.last, "last")
    if (typed && !typed.ok) return typed
    if (!before.ok) return before
    // The salary on file is not kept beside the answer: put right later, it is put right here as well.
    return { ok: true, value: { leave: { of, monthly: monthly.value, ...(typed && typed.value !== leaveLast(facts) ? { last: typed.value } : {}), given: before.value } } }
  }
  if (kind === "other") {
    const cents = money(r.cents, "cents", true)
    return cents.ok ? { ok: true, value: { other: { of, cents: cents.value } } } : cents
  }
  if (r.by === "none") return { ok: true, value: { [kind]: { of, by: "none" } } }
  if (r.by === "hand") {
    const cents = money(r.cents, "cents")
    return cents.ok ? { ok: true, value: { [kind]: { of, by: "hand", cents: cents.value } } } : cents
  }
  if (r.by !== "rule") return fail(`${kind}:required`)
  if (facts.salary === null) return fail("salary:required")
  if (kind === "sick") {
    const earned = money(r.earned, "earned"), excluded = whole(r.excluded, 0, facts.sick!.quarterDays)
    if (!earned.ok) return earned
    if (excluded === null) return fail("excluded:range")
    const counted = sickByRule(facts, earned.value, excluded)!
    return "refused" in counted ? fail(`cents:${counted.refused}`) : { ok: true, value: { sick: { of, by: "rule", earned: earned.value, excluded } } }
  }
  if (kind === "night") {
    const rate = NIGHT_RATES.find((one) => one === r.rate)
    return rate ? { ok: true, value: { night: { of, by: "rule", rate } } } : fail("night:required")
  }
  return { ok: true, value: { [kind]: { of, by: "rule" } } }
}
/** The lines a person writes on somebody's slip by hand; `hand` — a tax line written instead of the counted one. */
export function readPayrollLines(raw: unknown, facts: PayrollFacts, own: boolean): Read<Pick<PayrollAnswers, "extra" | "off" | "given" | "hand" | "trip">> {
  const r = record(raw)
  let problem: PayrollProblem | null = null
  const rows = (value: unknown, field: string) => {
    const list = Array.isArray(value) ? value : []
    if (list.length > PAYROLL_LINES_MAX) problem ??= `${field}:many`
    return list.slice(0, PAYROLL_LINES_MAX).map((one, index) => {
      const item = record(one), name = line(item.name), cents = money(item.cents, `${field}.${index}.cents`)
      if (!name) problem ??= `${field}.${index}.name:required`
      else if (name.length > PAYROLL_NAME_MAX) problem ??= `${field}.${index}.name:long`
      if (!cents.ok) problem ??= cents.problem
      return { name, cents: cents.ok ? cents.value : 0, withheld: WITHHELD.find((kind) => kind === item.withheld) ?? ("all" as const) }
    })
  }
  const extra = rows(r.extra, "extra"), off = rows(r.off, "off").map(({ name, cents }) => ({ name, cents })), given = rows(r.given, "given").map(({ name, cents }) => ({ name, cents }))
  const typed = record(r.hand), hand: Partial<Record<TaxLine, number>> = {}
  for (const one of TAX_LINES) {
    // Where the accountant withholds, the four sums are asked for as a question and are not emptied here.
    if (typed[one] === undefined || typed[one] === null || typed[one] === "") { if (!own) problem ??= `hand.${one}:required`; continue }
    const cents = money(typed[one], `hand.${one}`, true)
    if (cents.ok) hand[one] = cents.value; else problem ??= cents.problem
  }
  let trip: PayrollAnswers["trip"]
  if (facts.trip && r.trip !== undefined && r.trip !== null && r.trip !== "") {
    const cents = money(r.trip, "trip", true)
    if (cents.ok) trip = { of: facts.trip.days, cents: cents.value }; else problem ??= cents.problem
  }
  return problem ? { ok: false, problem } : { ok: true, value: { extra, off, given, hand, trip } }
}

// ── The slip ─────────────────────────────────────────────────────────────────────────────────────────────────

/** How a line came out, in numbers: each language says it in its own words. */
export type PayrollHow =
  | { kind: "salary"; monthly: number; worked: number; of: number; changed: boolean }
  // Two kinds of one line: the average was paid, or the salary for the same working days, being more. An app that knows only the first says the sum of the second without the first one's formula.
  | { kind: "leave" | "leaveFloor"; monthly: number; days: number; compared?: { average: number; floor: number; /** Null — not one for all the leaves of the month. */ last: number | null; workDays: number; of: number } }
  | { kind: "trip"; earned: number; workDays: number; days: number }
  | { kind: "sick"; daily: number; days: number }
  | { kind: "overtime"; minutes: number; norm: number }
  | { kind: "offday"; within: number; over: number; norm: number }
  | { kind: "night"; minutes: number; rate: number; norm: number }
  | { kind: "tax"; base: number; relief: number }
  | { kind: "share"; percent: number; of: number }
  | { kind: "order"; number: string }
  | { kind: "on"; day: string }
  | { kind: "adjust"; month: string; gross: number; withheld: number }
export type PayrollSection = "paid" | "withheld" | "held" | "given" | "adjust"
export interface PayrollLine { key: string; section: PayrollSection; name: string | null; cents: number; how: PayrollHow | null; hand: boolean }
/** Held back more than the law lets; the accountant looks, the CRM does not cut it by itself. */
export type PayrollNote = `over:${(typeof HELD_KINDS)[number]}`
export interface PayrollResult {
  lines: PayrollLine[]
  gross: number
  /** The tax and the insurance. */
  withheld: number
  held: number
  given: number
  /** The differences of months counted again. */
  adjust: number
  /** What the person receives now. */
  pay: number
  /** On top of the gross, from the company; null — the accountant counts it. */
  employer: EmployerCost | null
  /** Nothing is left to ask: until then the figures are what is known so far. */
  complete: boolean
  notes: PayrollNote[]
}

export function calculatePayroll(facts: PayrollFacts, answers: PayrollAnswers, rates: SettlementRates | null): PayrollResult {
  const lines: PayrollLine[] = [], base = { all: 0, income: 0 }
  const put = (section: PayrollSection, key: string, cents: number, how: PayrollHow | null = null, options: { name?: string | null; hand?: boolean; withheld?: Withheld } = {}) => {
    lines.push({ key, section, name: options.name ?? null, cents, how, hand: options.hand === true })
    if (section !== "paid" || options.withheld === "none") return
    base.income += cents
    if (options.withheld !== "income") base.all += cents
  }
  /** A line by the rule or by hand; nothing when it is not paid. */
  const priced = (key: "sick" | "overtime" | "offday" | "night", rule: () => { cents: number; how: PayrollHow } | null, withheld: Withheld = "all") => {
    const given = holds(key, facts, answers) ? answers[key]! : null
    if (!given || given.by === "none") return
    if (given.by === "hand") { put("paid", key, given.cents, null, { hand: true, withheld }); return }
    const counted = rule()
    if (counted?.cents) put("paid", key, counted.cents, counted.how, { withheld })
  }
  const { salary, monthDays } = facts, trip = facts.trip && (facts.trip.earned !== null || holds("trip", facts, answers)) ? facts.trip : null
  // The days of a trip leave the salary: they are paid by the average instead.
  const worked = facts.workedDays - (trip?.days ?? 0) + (holds("absent", facts, answers) && answers.absent!.paid ? facts.absent.length : 0)
  if (salary !== null && monthDays > 0) put("paid", "salary", part(salary, worked, monthDays), { kind: "salary", monthly: salary, worked, of: monthDays, changed: facts.salaryChanged })
  if (facts.addition && monthDays > 0) put("paid", "addition", part(facts.addition, worked, monthDays), { kind: "salary", monthly: facts.addition, worked, of: monthDays, changed: false })
  if (trip) { if (holds("trip", facts, answers)) put("paid", "trip", answers.trip!.cents, null, { hand: true }); else put("paid", "trip", tripPay(trip.earned!, trip.workDays, trip.days), { kind: "trip", earned: trip.earned!, workDays: trip.workDays, days: trip.days }) }
  const leave = holds("leave", facts, answers) ? answers.leave! : null
  if (leave) {
    const due = leaveOf(facts, leave)!
    if ("cents" in leave) put("paid", "leave", due.cents, null, { hand: true })
    else put("paid", "leave", due.cents, { kind: due.cents > due.average ? "leaveFloor" : "leave", monthly: leave.monthly, days: facts.leave!.days,
      ...(due.floor === null ? {} : { compared: { average: due.average, floor: due.floor, last: leave.last ?? leaveLast(facts), workDays: compared(facts).reduce((sum, one) => sum + one.workDays, 0), of: monthDays } }) })
  }
  // The pay for illness carries the income tax and no insurance (answer 3).
  priced("sick", () => { const own = answers.sick!, counted = sickByRule(facts, own.earned ?? 0, own.excluded ?? 0); return counted && !("refused" in counted) ? { cents: counted.cents, how: { kind: "sick", daily: counted.daily, days: facts.sick!.companyDays } } : null }, "income")
  if (holds("other", facts, answers) && answers.other!.cents) put("paid", "other", answers.other!.cents, null, { hand: true })
  priced("overtime", () => { const cents = overtimeByRule(facts); return cents === null ? null : { cents, how: { kind: "overtime", minutes: facts.overtime.minutes, norm: facts.norm } } })
  priced("offday", () => { const counted = offdayByRule(facts); return counted && { cents: counted.cents, how: { kind: "offday", within: counted.within, over: counted.over, norm: facts.norm } } })
  priced("night", () => { const rate = answers.night!.rate ?? 20, cents = nightByRule(facts, rate); return cents === null ? null : { cents, how: { kind: "night", minutes: facts.night.minutes, rate, norm: facts.norm } } })
  facts.bonuses.forEach((one, index) => put("paid", `bonus.${index}`, one.cents, { kind: "order", number: one.number }))
  answers.extra?.forEach((one, index) => put("paid", `extra.${index}`, one.cents, null, { name: one.name, hand: true, withheld: one.withheld }))

  const counted: Record<TaxLine, number | null> = rates
    ? { incomeTax: payrollTax(base.income, facts.mainJob, facts.relief, rates), social: socialOf(base.all, rates), unemployment: unemploymentOf(base.all, rates), medical: medicalOf(base.all, rates) }
    : { incomeTax: null, social: null, unemployment: null, medical: null }
  let tax = 0
  for (const one of TAX_LINES) {
    const typed = answers.hand?.[one], cents = typed ?? counted[one]
    if (cents === null || cents === undefined) continue
    if (one === "incomeTax") tax = cents
    put("withheld", one, cents, one === "incomeTax" && typed === undefined ? { kind: "tax", base: base.income, relief: reliefTotal(base.income, facts, rates!) } : null, { hand: typed !== undefined })
  }

  const notes: PayrollNote[] = [], heldBy = { alimony: 0, debt: 0, other: 0 }, income = lines.reduce((sum, one) => sum + (one.section === "paid" ? one.cents : 0), 0)
  for (const one of facts.held) {
    // A share is of all the month's income after the tax: which incomes a writ names, its paper says, and then the sum is written.
    const cents = one.percent !== null ? alimonyOf(income, tax, one.percent) : one.cents ?? answers.held?.[one.id]
    if (!cents) continue
    put("held", `held.${one.id}`, cents, one.percent !== null ? { kind: "share", percent: one.percent, of: Math.max(0, income - tax) } : null, { name: one.name })
    heldBy[one.kind] += cents
  }
  answers.off?.forEach((one, index) => { put("held", `off.${index}`, one.cents, null, { name: one.name, hand: true }); heldBy.other += one.cents })
  for (const kind of HELD_KINDS) if (heldBy[kind] * 100 > (income - tax) * HELD_LIMITS[kind]) notes.push(`over:${kind}`)
  if (leave?.given) put("given", "leavePaid", leave.given)
  if (facts.advance) put("given", "advance", facts.advance.cents, { kind: "on", day: facts.advance.on })
  answers.given?.forEach((one, index) => put("given", `given.${index}`, one.cents, null, { name: one.name, hand: true }))
  answers.adjust?.forEach((one) => put("adjust", `adjust.${one.month}`, one.net, { kind: "adjust", month: one.month, gross: one.gross, withheld: one.gross - one.net }))

  const sum = (section: PayrollSection) => lines.reduce((total, one) => total + (one.section === section ? one.cents : 0), 0)
  const gross = sum("paid"), withheld = sum("withheld"), held = sum("held"), given = sum("given"), adjust = sum("adjust")
  return { lines, gross, withheld, held, given, adjust, pay: gross - withheld - held - given + adjust, employer: rates ? employerCost(base.all) : null, complete: questionsOf(facts, answers, rates !== null).length === 0, notes }
}
const reliefTotal = (income: number, facts: PayrollFacts, rates: SettlementRates) => (facts.mainJob ? (facts.relief.status ?? 0) * 100 + (facts.relief.dependents ? 5000 : 0) + (income <= rates.exemptUpTo ? rates.exempt : 0) : 0)

/** What the leave alone leaves in the hand: the sum paid before it began, when nobody has written it. */
export function leaveInHand(facts: PayrollFacts, answers: PayrollAnswers, rates: SettlementRates | null, by: { monthly: number; last?: number } | { cents: number }): number | null {
  if (!rates || !facts.leave) return null
  const rest: PayrollAnswers = { ...answers, hand: undefined, leave: undefined }, before = calculatePayroll(facts, rest, rates), after = calculatePayroll(facts, { ...rest, leave: { of: facts.leave.days, ...by, given: null } }, rates)
  return Math.max(0, after.gross - after.withheld - (before.gross - before.withheld))
}

// ── A month counted again ────────────────────────────────────────────────────────────────────────────────────

const taxOf = (result: PayrollResult, key: TaxLine) => result.lines.find((one) => one.section === "withheld" && one.key === key)?.cents ?? 0
/**
 * What an approved month would be now against what it was, less what has been paid for it since: the difference is of that
 * month, by its own rates and reliefs, and is not taxed again as a new salary (answer 12). Null — nothing has changed.
 */
export function adjustmentOf(month: string, was: PayrollResult, now: PayrollResult, paid: readonly Adjustment[]): Adjustment | null {
  const before = (key: "gross" | TaxLine) => paid.reduce((sum, one) => sum + one[key], 0)
  const gross = now.gross - was.gross - before("gross"), [incomeTax, social, unemployment, medical] = TAX_LINES.map((key) => taxOf(now, key) - taxOf(was, key) - before(key))
  const own = (key: keyof EmployerCost) => (now.employer?.[key] ?? 0) - (was.employer?.[key] ?? 0) - paid.reduce((sum, one) => sum + one.employer[key], 0)
  return gross || incomeTax || social || unemployment || medical ? { month, gross, incomeTax, social, unemployment, medical, net: gross - incomeTax - social - unemployment - medical, employer: { social: own("social"), unemployment: own("unemployment"), medical: own("medical") } } : null
}

/** Two differences of one month, found one after another: what was paid for it in all. */
export const addAdjustments = (a: Adjustment, b: Adjustment): Adjustment => ({
  month: a.month, gross: a.gross + b.gross, incomeTax: a.incomeTax + b.incomeTax, social: a.social + b.social, unemployment: a.unemployment + b.unemployment, medical: a.medical + b.medical, net: a.net + b.net,
  employer: { social: a.employer.social + b.employer.social, unemployment: a.employer.unemployment + b.employer.unemployment, medical: a.employer.medical + b.employer.medical },
})

// ── The advance ──────────────────────────────────────────────────────────────────────────────────────────────

/** A share of the salary, to a whole manat: nobody is handed qəpik in the middle of a month. */
export const advanceOf = (salary: number | null, percent: number) => (salary === null ? null : Math.floor(part(salary, percent, 100) / 100) * 100)

export interface PayrollTotals { people: number; gross: number; withheld: number; held: number; given: number; adjust: number; pay: number; /** Null — the accountant counts what the company pays. */ employer: number | null }
export function payrollTotals(results: readonly PayrollResult[]): PayrollTotals {
  const total: PayrollTotals = { people: results.length, gross: 0, withheld: 0, held: 0, given: 0, adjust: 0, pay: 0, employer: 0 }
  for (const one of results) {
    for (const key of ["gross", "withheld", "held", "given", "adjust", "pay"] as const) total[key] += one[key]
    total.employer = total.employer === null || one.employer === null ? null : total.employer + one.employer.social + one.employer.unemployment + one.employer.medical
  }
  return total
}
