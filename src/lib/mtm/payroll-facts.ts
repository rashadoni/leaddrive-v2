/**
 * What the CRM knows about a month of pay, for everybody at once (rules: src/lib/mtm/payroll.ts): the days and minutes of
 * the timesheet, the salaries in force, approved leave, illness and trips, signed bonuses, the advance paid, and what
 * stands from month to month. Nothing is written here and nothing is guessed: a day without a mark is named, a salary that
 * is not written is null.
 *
 * Who is in it: everybody Personnel keeps who worked in the month. Somebody whose last day is in this month is paid by
 * «Son haqq-hesab» (final-settlement.ts) and is only named.
 *
 * Called inside the tenant's context, in the caller's transaction: the tables are under FORCE RLS.
 */
import type { Prisma } from "@prisma/client"
import { decryptForTenantBound, encryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { AttendanceRequestDetailsSchema, AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { readAttendanceEmploymentSpans } from "@/lib/mtm/attendance-employee-store"
import { attendanceCountedOvertimeSeconds, attendanceOvertimeRows } from "@/lib/mtm/attendance-overtime"
import type { MtmAttendanceReportRow } from "@/lib/mtm/attendance-report"
import { readAttendanceProjectionInTransaction } from "@/lib/mtm/attendance-report-store"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import { openPaperFields } from "@/lib/mtm/employee-documents-store"
import { templateSum, type BonusFields } from "@/lib/mtm/employee-templates"
import { payHistoriesOf, type PayHistory } from "@/lib/mtm/employment-changes-store"
import { monthPay, part } from "@/lib/mtm/final-settlement"
import { workingDaysOfCards } from "@/lib/mtm/final-settlement-store"
import { leaveSpanTone, readLeaveHolidays } from "@/lib/mtm/leave-store"
import { leaveChargedDates } from "@/lib/mtm/leave-year"
import { addDateKeyDays } from "@/lib/mtm/mobile-week"
import { HELD_KINDS, PAYROLL_HELD_MAX, PAYROLL_NAME_MAX, payMonthAfter, payMonthEnd, type PayrollFacts, type PayrollHeld, type PaySpan } from "@/lib/mtm/payroll"
import { SICK_COMPANY_DAYS, SICK_RECORD_MONTHS, STATUS_RELIEFS, type StatusRelief } from "@/lib/mtm/payroll-rules"
import { mtmWorkdayPauses } from "@/lib/mtm/workday-pauses"
import { dateInputValueInTimezone, localDateTimeToUtc } from "@/lib/timezone"

type Tx = Prisma.TransactionClient
export const PAYROLL_PERSONS_TABLE = "mtm_payroll_persons"
export const PAYROLL_SLIPS_TABLE = "mtm_payroll_slips"
const PEOPLE_MAX = 5000
const dayOf = (value: Date) => value.toISOString().slice(0, 10)
const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`)
const daysOf = (from: string, to: string) => { const days: string[] = []; for (let day = from; day <= to; day = addDateKeyDays(day, 1)) days.push(day); return days }

/** What stands from month to month. `relief.until` — the last day the paper for it is good; null — no end. */
export interface PayrollStanding { mainJob: boolean; relief: { status: StatusRelief | null; dependents: boolean; until: string | null }; account: string | null; bank: string | null; held: PayrollHeld[] }
export const NO_STANDING: PayrollStanding = { mainJob: true, relief: { status: null, dependents: false, until: null }, account: null, bank: null, held: [] }
export const sealStanding = (organizationId: string, value: PayrollStanding) => encryptForTenantBound(organizationId, PAYROLL_PERSONS_TABLE, "details", JSON.stringify(value))
/** A row that does not open is refused, never read as a person without alimony. */
export function openStanding(organizationId: string, sealed: string): PayrollStanding {
  try {
    const value = JSON.parse(decryptForTenantBound(organizationId, PAYROLL_PERSONS_TABLE, "details", sealed)) as Partial<PayrollStanding>
    if (!value || typeof value !== "object") throw new Error("not a standing")
    return {
      mainJob: value.mainJob !== false, relief: { status: STATUS_RELIEFS.find((one) => one === value.relief?.status) ?? null, dependents: value.relief?.dependents === true, until: typeof value.relief?.until === "string" ? value.relief.until : null }, account: typeof value.account === "string" ? value.account : null, bank: typeof value.bank === "string" ? value.bank : null,
      held: (Array.isArray(value.held) ? value.held : []).filter((one) => one && typeof one.id === "string" && typeof one.name === "string" && HELD_KINDS.includes(one.kind) && (one.cents === null || Number.isInteger(one.cents)) && (one.percent === null || typeof one.percent === "number"))
        .slice(0, PAYROLL_HELD_MAX).map((one) => ({ id: one.id, kind: one.kind, name: one.name.slice(0, PAYROLL_NAME_MAX), cents: one.cents, percent: one.percent })),
    }
  } catch { throw new AttendanceRequestError("MTM_ATTENDANCE_PAYROLL_UNREADABLE", 409) }
}

export interface PayrollPerson {
  id: string; userId: string | null; name: string; position: string | null; unit: string | null
  currency: string
  facts: PayrollFacts
  standing: PayrollStanding
}
export async function readStandings(tx: Tx, organizationId: string, ids: readonly string[]): Promise<Map<string, PayrollStanding>> {
  const rows = await tx.mtmPayrollPerson.findMany({ where: { organizationId, agentId: { in: [...ids] } }, select: { agentId: true, details: true } }) as Array<{ agentId: string; details: string }>
  return new Map(rows.map((row) => [row.agentId, openStanding(organizationId, row.details)]))
}
export interface PayrollLeaving { id: string; name: string; position: string | null; lastDay: string; /** The order of leaving that carries the settlement; null — the person was closed without one. */ exitId: string | null }

type Away = { leave: Array<PaySpan & { days: Set<string>; whole: number }>; /** Of the year before as well: an illness is counted from its first day, and earlier ones leave the average. */ sick: PaySpan[]; other: Array<PaySpan & { days: Set<string> }>; trip: Array<PaySpan & { days: Set<string> }>; unpaid: Set<string> }
/** Approved whole days of each kind that touch the month; illnesses of the two years before it too. */
async function readAway(tx: Tx, organizationId: string, agentIds: readonly string[], from: string, to: string): Promise<Map<string, Away>> {
  const rows = await tx.mtmHrmRequest.findMany({ where: { organizationId, agentId: { in: [...agentIds] }, status: "APPROVED", startDate: { lte: dateOf(to) }, endDate: { gte: dateOf(`${payMonthAfter(from.slice(0, 7), -27)}-01`) } }, orderBy: [{ startDate: "asc" }, { id: "asc" }], select: { agentId: true, startDate: true, endDate: true, attendanceDetails: true } })
  const holidays = await readLeaveHolidays(tx, organizationId), found = new Map<string, Away>()
  for (const row of rows) {
    const details = AttendanceRequestDetailsSchema.safeParse(row.attendanceDetails)
    if (!details.success || details.data.unit !== "DAYS" || details.data.kind === "TIME_CORRECTION") continue
    const kind = details.data.dayKind, tone = leaveSpanTone(kind), start = dayOf(row.startDate), end = dayOf(row.endDate), first = start > from ? start : from, last = end < to ? end : to
    if (!tone || (end < from && (tone !== "sick" || kind.group === "UNPAID_LEAVE"))) continue
    const away = found.get(row.agentId) ?? { leave: [], sick: [], other: [], trip: [], unpaid: new Set<string>() }
    found.set(row.agentId, away)
    if (kind.group === "UNPAID_LEAVE") for (const day of daysOf(first, last)) away.unpaid.add(day)
    // A leave is paid by the calendar days it is charged for: not the holidays inside it.
    else if (tone === "leave") away.leave.push({ from: start, to: end, days: new Set(leaveChargedDates(first, last, holidays)), whole: leaveChargedDates(start, end, holidays).length })
    else if (tone === "sick") away.sick.push({ from: start, to: end })
    else away[tone].push({ from: start, to: end, days: new Set(daysOf(first, last)) })
  }
  return found
}

/** The signed bonuses of the month and of the year before it; the order writes them in the company's own currency. */
async function readBonuses(tx: Tx, organizationId: string, agentIds: readonly string[], month: string, orgCurrency: string): Promise<Map<string, Array<{ month: string; number: string; cents: number }>>> {
  const papers = await tx.mtmEmployeeSignDocument.findMany({
    // The order of a month is not written a year before it.
    where: { organizationId, agentId: { in: [...agentIds] }, templateKey: "bonus", sealedFields: { not: null }, createdAt: { gte: dateOf(`${payMonthAfter(month, -27)}-01`) }, signDocument: { envelopes: { some: { status: "completed" } } } },
    orderBy: [{ createdAt: "asc" }], select: { agentId: true, orderNumber: true, sealedFields: true },
  })
  const found = new Map<string, Array<{ month: string; number: string; cents: number }>>()
  for (const paper of papers) {
    const fields = openPaperFields<BonusFields>(organizationId, paper.sealedFields!), sum = templateSum(fields.amount, orgCurrency)
    if (sum) found.set(paper.agentId, [...(found.get(paper.agentId) ?? []), { month: fields.month, number: paper.orderNumber ?? "", cents: sum.cents }])
  }
  return found
}

const minutes = (seconds: number) => Math.floor(seconds / 60)
/** Minutes of a day's work that fall between 22:00 and 06:00 where the person works, without the breaks. */
export function nightMinutes(row: Pick<MtmAttendanceReportRow, "startedAt" | "completedAt" | "timezone" | "events" | "factsState">): number {
  if (row.factsState !== "VALID" || !row.startedAt || !row.completedAt) return 0
  const start = Date.parse(row.startedAt), end = Date.parse(row.completedAt), overlap = (a: number, b: number, c: number, d: number) => Math.max(0, Math.min(b, d) - Math.max(a, c))
  const breaks = mtmWorkdayPauses(row.events.map((event) => ({ type: event.type, occurredAt: event.occurredAt, appliedAt: event.appliedAt }))).map((one): [number, number] => [one.from.getTime(), one.to?.getTime() ?? end])
  let total = 0
  for (let day = addDateKeyDays(dateInputValueInTimezone(new Date(start), row.timezone), -1); ; day = addDateKeyDays(day, 1)) {
    const from = localDateTimeToUtc(`${day}T22:00`, row.timezone).getTime(), to = localDateTimeToUtc(`${addDateKeyDays(day, 1)}T06:00`, row.timezone).getTime()
    if (from >= end) break
    total += overlap(start, end, from, to) - breaks.reduce((sum, [a, b]) => sum + overlap(Math.max(start, a), Math.min(end, b), from, to), 0)
  }
  return Math.max(0, Math.floor(total / 60_000))
}

/** What a person earned in a month by the salaries on file, for the working days they were employed; null — on one of them no salary is written. */
function earnedIn(month: string, known: { pay: PayHistory; currency: string; works: (day: string) => boolean; hired: string | null; bonuses: ReadonlyArray<{ month: string; cents: number }> }, without?: ReadonlySet<string>): { cents: number | null; days: number; full: boolean } {
  const first = `${month}-01`, last = payMonthEnd(month), from = known.hired && known.hired > first ? known.hired : first, all = daysOf(first, last).filter(known.works), own = all.filter((day) => day >= from && !without?.has(day))
  if (from > last || !own.length) return { cents: 0, days: 0, full: false }
  const pay = monthPay(month, { salaries: known.pay.salaries, additions: known.pay.additions, currency: known.currency, works: known.works }, from, last)
  const bonus = known.bonuses.reduce((sum, one) => sum + (one.month === month ? one.cents : 0), 0)
  return { cents: pay && part(pay.salary + pay.addition, own.length, all.length) + bonus, days: own.length, full: from === first }
}

/** The four whole quarters before the month an illness began in. */
export function sickQuarters(start: string): PaySpan {
  const quarter = `${start.slice(0, 5)}${String(Math.floor((Number(start.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, "0")}`
  return { from: `${payMonthAfter(quarter, -12)}-01`, to: payMonthEnd(payMonthAfter(quarter, -1)) }
}
/** Papers that follow one another are one illness: its first fourteen days are counted once, over the month's edge as well. */
export function sickCases(spans: readonly PaySpan[]): PaySpan[] {
  const cases: PaySpan[] = []
  for (const one of [...spans].sort((a, b) => a.from.localeCompare(b.from))) {
    const last = cases.at(-1)
    if (last && one.from <= addDateKeyDays(last.to, 1)) { if (one.to > last.to) last.to = one.to } else cases.push({ ...one })
  }
  return cases
}

function factsOf(input: {
  month: string; hired: string | null; works: (day: string) => boolean; rows: readonly MtmAttendanceReportRow[]; away: Away | undefined; pay: PayHistory; currency: string
  bonuses: ReadonlyArray<{ month: string; number: string; cents: number }>; standing: PayrollStanding; advance: PayrollFacts["advance"]
}): PayrollFacts {
  const { month, hired, works, rows, away, pay, currency, standing } = input, from = `${month}-01`, to = payMonthEnd(month), first = hired && hired > from ? hired : from
  const byDay = new Map(rows.map((row) => [row.date, row])), all = daysOf(from, to)
  // A person who works in shifts has working days of their own; without a timesheet the company's calendar says it.
  const isWork = (day: string) => byDay.get(day)?.isWorkingDay ?? works(day), working = all.filter(isWork), absent: string[] = []
  const usual = Math.max(0, ...working.map((day) => minutes(byDay.get(day)?.expectedWorkSeconds ?? 0))) || USUAL_DAY, planned = (day: string) => minutes(byDay.get(day)?.expectedWorkSeconds ?? 0) || usual
  let ahead = 0, workedMinutes = 0, ownNorm = 0
  const worked = working.filter((day) => {
    if (day < first) return false
    const row = byDay.get(day), kind = row?.dayKind
    if (row?.kind === "APPROVED_REQUEST" && kind && !kind.countsAsWorked && kind.unit === "DAYS") return false
    ownNorm += planned(day)
    if (row?.kind === "ABSENT") { absent.push(day); return false }
    if (row?.kind === "UPCOMING") ahead += 1
    workedMinutes += row?.workdayId && row.workedSeconds !== null ? Math.min(minutes(row.workedSeconds), planned(day)) : planned(day)
    return true
  })
  const over = attendanceOvertimeRows(rows.filter((row) => row.isWorkingDay)), offday = rows.filter((row) => !row.isWorkingDay && (row.workedSeconds ?? 0) > 0)
  const known = { pay, currency, works: isWork, hired, bonuses: input.bonuses }, own = monthPay(month, { salaries: pay.salaries, additions: pay.additions, currency, works: isWork }, first, to)
  const spansOf = (list: readonly PaySpan[]) => list.map(({ from: start, to: end }) => ({ from: start, to: end })), countOf = (list: ReadonlyArray<{ days: Set<string> }>) => new Set(list.flatMap((one) => [...one.days])).size
  const workingIn = (list: ReadonlyArray<{ days: Set<string> }>) => { const days = new Set(list.flatMap((one) => [...one.days])); return working.filter((day) => day >= first && days.has(day)).length }
  const leave = away?.leave ?? [], other = away?.other ?? [], trip = away?.trip ?? []

  /** The average of the full months among the twelve before the leave began. */
  const leaveMonthly = () => {
    const start = leave[0].from.slice(0, 7), months = Array.from({ length: 12 }, (_, index) => earnedIn(payMonthAfter(start, index - 12), { ...known, works })).filter((one) => one.full && one.cents !== null)
    return months.length ? part(months.reduce((sum, one) => sum + one.cents!, 0), 1, months.length) : own ? own.salary + own.addition : null
  }
  const tripBase = () => {
    const months = [-2, -1].map((back) => earnedIn(payMonthAfter(month, back), { ...known, works })), workDays = months.reduce((sum, one) => sum + one.days, 0)
    return { earned: workDays && months.every((one) => one.cents !== null) ? months.reduce((sum, one) => sum + one.cents!, 0) : null, workDays }
  }
  return {
    month, mainJob: standing.mainJob, relief: standing.relief.until && standing.relief.until < from ? { status: null, dependents: false } : { status: standing.relief.status, dependents: standing.relief.dependents },
    salary: own?.salary ?? null, salaryChanged: pay.salaries.some((one) => one.from > first && one.from <= to), addition: own?.addition ?? 0,
    monthDays: working.length, workedDays: worked.length, ahead, norm: working.reduce((sum, day) => sum + planned(day), 0), ownNorm, workedMinutes,
    absent, noMarks: absent.length > 0 && !rows.some((row) => row.workdayId), unpaidDays: away ? working.filter((day) => away.unpaid.has(day)).length : 0,
    leave: countOf(leave) ? { spans: spansOf(leave), days: countOf(leave), whole: leave.reduce((sum, one) => sum + one.whole, 0), monthly: leaveMonthly() } : null,
    sick: sickOf({ month, spans: away?.sick ?? [], known: { ...known, works } }),
    other: workingIn(other) ? { spans: spansOf(other), days: workingIn(other) } : null,
    trip: workingIn(trip) ? { spans: spansOf(trip), days: workingIn(trip), ...tripBase() } : null,
    overtime: { minutes: minutes(over.reduce((sum, one) => sum + attendanceCountedOvertimeSeconds(one), 0)), agreed: minutes(over.reduce((sum, one) => sum + Math.min(one.approvedSeconds ?? 0, one.excessSeconds ?? 0), 0)) },
    offday: { minutes: minutes(offday.reduce((sum, row) => sum + (row.workedSeconds ?? 0), 0)), dates: offday.map((row) => row.date) },
    night: { minutes: rows.reduce((sum, row) => sum + nightMinutes(row), 0) },
    bonuses: input.bonuses.filter((one) => one.month === month).map(({ number, cents }) => ({ number, cents })), held: standing.held, advance: input.advance,
  }
}
/** A working day nobody has planned the hours of. */
const USUAL_DAY = 480

function sickOf({ month, spans, known }: { month: string; spans: readonly PaySpan[]; known: Parameters<typeof earnedIn>[1] }): PayrollFacts["sick"] {
  const from = `${month}-01`, to = payMonthEnd(month), cases = sickCases(spans).filter((one) => one.from <= to && one.to >= from)
  if (!cases.length) return null
  const inMonth = (one: PaySpan) => daysOf(one.from > from ? one.from : from, one.to < to ? one.to : to), start = cases[0].from
  const companyDays = cases.reduce((sum, one) => sum + inMonth(one).filter((day) => day < addDateKeyDays(one.from, SICK_COMPANY_DAYS)).length, 0)
  const quarters = sickQuarters(start), before = new Set(sickCases(spans).filter((one) => one.from < start).flatMap((one) => daysOf(one.from, one.to)).filter((day) => day >= quarters.from && day <= quarters.to))
  const months = Array.from({ length: 12 }, (_, index) => earnedIn(payMonthAfter(quarters.from.slice(0, 7), index), known, before)), whole = months.every((one) => one.cents !== null) && Boolean(known.hired && known.hired <= quarters.from)
  // Four times what was paid to the insurance for a month: over 8 000 AZN it is less than what was earned.
  const insured = (cents: number) => (cents > 800_000 ? 800_000 + part(cents - 800_000, 84, 100) : cents)
  return {
    spans: cases.map(({ from: a, to: b }) => ({ from: a, to: b })), start, days: cases.reduce((sum, one) => sum + inMonth(one).length, 0), companyDays,
    earned: whole ? months.reduce((sum, one) => sum + insured(one.cents!), 0) : null, quarterDays: daysOf(quarters.from, quarters.to).length, quarters, excluded: before.size,
    record: Boolean(known.hired && known.hired <= monthsBefore(start, SICK_RECORD_MONTHS)),
  }
}
const monthsBefore = (day: string, months: number) => { const month = payMonthAfter(day.slice(0, 7), -months), last = payMonthEnd(month), same = `${month}-${day.slice(8)}`; return same > last ? last : same }

const CARD = { id: true, userId: true, name: true, position: true, status: true, teamId: true, department: { select: { name: true } }, team: { select: { name: true } } } satisfies Prisma.MtmAgentSelect
type Card = Prisma.MtmAgentGetPayload<{ select: typeof CARD }>
/** Everybody who worked in the month, and those who leave in it. `advances` — paid already, by the person. */
export async function readPayrollPeople(tx: Tx, organizationId: string, month: string, input: { now: Date; timezone: string; orgCurrency: string; advances?: ReadonlyMap<string, { cents: number; on: string }> }): Promise<{ people: PayrollPerson[]; leaving: PayrollLeaving[] }> {
  const from = `${month}-01`, to = payMonthEnd(month), { now, timezone, orgCurrency } = input
  const cards = await tx.mtmAgent.findMany({ where: { organizationId, ...ATTENDANCE_TRACKED_CARD_WHERE }, orderBy: [{ name: "asc" }, { id: "asc" }], take: PEOPLE_MAX, select: CARD }) as Card[]
  const spans = await readAttendanceEmploymentSpans(tx, organizationId, cards.map((card) => card.id), timezone)
  const orders = await tx.mtmEmploymentExit.findMany({ where: { organizationId, cancelledAt: null, lastDay: { gte: dateOf(from), lte: dateOf(to) } }, orderBy: [{ createdAt: "desc" }], select: { id: true, agentId: true, lastDay: true } })
  const exitOf = new Map<string, { id: string; lastDay: string }>(orders.map((row) => [row.agentId, { id: row.id, lastDay: dayOf(row.lastDay) }]))
  const staff: Card[] = [], leaving: PayrollLeaving[] = []
  for (const card of cards) {
    const span = spans.get(card.id), exit = exitOf.get(card.id), leftOn = exit?.lastDay ?? span?.leftOn ?? null
    if ((span?.hiredOn && span.hiredOn > to) || (leftOn && leftOn < from) || (card.status !== "ACTIVE" && !leftOn)) continue
    if (leftOn && leftOn <= to) leaving.push({ id: card.id, name: card.name, position: card.position?.trim() || null, lastDay: leftOn, exitId: exit?.id ?? null })
    else staff.push(card)
  }
  const ids = staff.map((card) => card.id)
  if (!ids.length) return { people: [], leaving }
  const rows = new Map<string, MtmAttendanceReportRow[]>()
  try {
    const report = await readAttendanceProjectionInTransaction(tx, { organizationId, authorizedEmployeeIds: ids, query: { from, to, form: "ALL" }, now })
    for (const row of report.accountingRows ?? report.rows) rows.set(row.employeeId, [...(rows.get(row.employeeId) ?? []), row])
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith("MTM_ATTENDANCE_")) throw error
    // Without a timesheet that reads, nobody's days are taken as worked.
    throw new AttendanceRequestError("MTM_ATTENDANCE_PAYROLL_TIMESHEET", 409)
  }
  const works = await workingDaysOfCards(tx, organizationId, `${payMonthAfter(month, -27)}-01`, to), pay = await payHistoriesOf(tx, organizationId, ids)
  const away = await readAway(tx, organizationId, ids, from, to), bonuses = await readBonuses(tx, organizationId, ids, month, orgCurrency)
  const standing = await readStandings(tx, organizationId, ids)
  const people = staff.map((card): PayrollPerson => {
    const history = pay.get(card.id)!, currency = history.salaries.filter((one) => one.from <= to).at(-1)?.pay.currency ?? orgCurrency, stands = standing.get(card.id) ?? NO_STANDING, hired = spans.get(card.id)?.hiredOn ?? null
    return {
      id: card.id, userId: card.userId, name: card.name, position: card.position?.trim() || null, unit: card.department?.name ?? card.team?.name ?? null, currency, standing: stands,
      facts: factsOf({ month, hired, works: works(card), rows: rows.get(card.id) ?? [], away: away.get(card.id), pay: history, currency, bonuses: currency === orgCurrency ? bonuses.get(card.id) ?? [] : [], standing: stands, advance: input.advances?.get(card.id) ?? null }),
    }
  })
  return { people, leaving }
}
