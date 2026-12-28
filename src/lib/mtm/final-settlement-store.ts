/**
 * «Son haqq-hesab» of one order of leaving (rules: src/lib/mtm/final-settlement.ts): what the CRM knows is laid into the
 * form — the salaries of the year, the timesheet of the last month, the unused leave of every work year, a signed bonus —,
 * a person looks at it, changes what was paid otherwise, and saves. The saved sums are what the accountant's sheet prints;
 * until then its lines stay empty.
 *
 * Who: an administrator or HR who sees salaries; nobody counts their own. The sums lie sealed beside the order, the journal
 * says who counted and when. A calculation is never changed behind anybody's back: when the timesheet or a salary changed
 * after it was saved, the page says so and the person counts again.
 *
 * Called inside the tenant's context: the table is under FORCE RLS.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { AttendanceRequestDetailsSchema, AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { readAttendanceProjectionInTransaction } from "@/lib/mtm/attendance-report-store"
import { readAttendanceRules } from "@/lib/mtm/attendance-rule-store"
import { attendanceRuleForDate } from "@/lib/mtm/attendance-rules"
import { addDateKeyDays } from "@/lib/mtm/mobile-week"
import { addLeaveMonths, leaveChargedDates, leaveYearsLeft } from "@/lib/mtm/leave-year"
import { leaveAverage, leavePartsOf } from "@/lib/mtm/leave-pay"
import { leaveSpanTone, readLeaveFacts, readLeaveHolidays } from "@/lib/mtm/leave-store"
import { resolveWorkCalendarDay, workCalendarDateKey, type WorkCalendarOverride } from "@/lib/mtm/work-calendar"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { openPaperFields } from "@/lib/mtm/employee-documents-store"
import { templateSum, type BonusFields } from "@/lib/mtm/employee-templates"
import { payHistoryOf } from "@/lib/mtm/employment-changes-store"
import { leaveDue } from "@/lib/mtm/payroll-rules"
import { requirePayAccess } from "@/lib/mtm/pay-store"
import { auditExit, exitCard, openSettlement, ownExit, sealSettlement, type OwnExit } from "@/lib/mtm/employment-exits-store"
import {
  calculateSettlement, keptDraft, readSettlementInput, settlementDraft, SETTLEMENT_MONTHS, SETTLEMENT_NAME_MAX,
  type SettlementCase, type SettlementDraft, type SettlementKnown, type SettlementResult,
} from "@/lib/mtm/final-settlement"

type Tx = Prisma.TransactionClient
const refuse = (code: string, status = 409): never => { throw new AttendanceRequestError(code, status) }
const dayOf = (value: Date) => value.toISOString().slice(0, 10)
const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`)
const lastOf = (month: string) => dayOf(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)))
/** The lines the CRM adds by itself, in the language of the sheet they are printed on. */
const TAKEN_NAME = (spans: ReadonlyArray<{ from: string; to: string }>) => `Məzuniyyət haqqı, ${spans.map((one) => (one.from === one.to ? dotted(one.from) : `${dotted(one.from)}–${dotted(one.to)}`)).join(", ")}`.slice(0, SETTLEMENT_NAME_MAX)
const dotted = (day: string) => day.split("-").reverse().join(".")
const PAPER_NAMES = { addition: "Əvəzetmə əlavəsi", bonus: (number: string) => `Mükafat, əmr № ${number}` }

/** Whole days away in a month: what was really paid for them, only the accountant knows. */
export interface SettlementMonthAbout { month: string; sick: number; unpaid: number; bonuses: Array<{ number: string; cents: number }> }
export interface SettlementPage {
  exit: SettlementCase
  currency: string
  /** The form as the CRM fills it in today. */
  draft: SettlementDraft
  saved: { draft: SettlementDraft; result: SettlementResult; on: string; by: string | null; /** What it was counted from has changed since. */ stale: boolean } | null
  /** Sent back with a save: somebody else's calculation is not written over unseen. */
  version: string | null
  months: SettlementMonthAbout[]
  last: {
    month: string
    /** Days not worked: leave, illness, absence. */ away: { leave: number; sick: number; absent: number }
    /** Days still ahead, taken as worked. */ ahead: number
    /** Leave really taken in the month, by the rule of a month of pay (`leaveDue`) — not the unused days. Whether it was paid before it began, only the accountant knows. Null — none, or not everything it is counted by is known. */
    taken: { days: number; cents: number; name: string } | null
  }
  leave: { known: boolean; years: Array<{ from: string; to: string; months: number; spare: number; earned: number }> }
}

/** The company's working days, for anybody of it: its own calendar first, then the weekend of the rule in force. */
export async function workingDaysOfCards(tx: Tx, organizationId: string, from: string, to: string, one?: { id: string; teamId: string | null }): Promise<(card: { id: string; teamId: string | null }) => (day: string) => boolean> {
  const rules = await readAttendanceRules(organizationId, tx)
  const rows = await tx.mtmWorkCalendarDay.findMany({
    where: { organizationId, deletedAt: null, date: { gte: dateOf(from), lte: dateOf(to) }, ...(one ? { OR: [{ teamId: null, agentId: null }, ...(one.teamId ? [{ teamId: one.teamId, agentId: null }] : []), { agentId: one.id, teamId: null }] } : {}) },
    select: { id: true, date: true, kind: true, name: true, teamId: true, agentId: true, movedToDate: true, routePlanningAllowed: true },
  }) as WorkCalendarOverride[]
  const byDay = new Map<string, WorkCalendarOverride[]>()
  for (const row of rows) { const day = workCalendarDateKey(row.date); byDay.set(day, [...(byDay.get(day) ?? []), row]) }
  return (card) => (day) => {
    const own = byDay.get(day)?.filter((row) => (!row.teamId && !row.agentId) || (row.teamId !== null && row.teamId === card.teamId) || row.agentId === card.id)
    const found = own?.length ? resolveWorkCalendarDay({ date: day, overrides: own, teamId: card.teamId, agentId: card.id }) : null
    return found?.overrideId ? found.isWorkingDay : !attendanceRuleForDate(rules, day).weekendDays.includes(dateOf(day).getUTCDay())
  }
}
const workingDays = async (tx: Tx, organizationId: string, card: { id: string; teamId: string | null }, from: string, to: string) => (await workingDaysOfCards(tx, organizationId, from, to, card))(card)

/** The last month by the timesheet: its working days, and those the person works or will have worked by the last one. */
async function lastMonth(tx: Tx, organizationId: string, exit: SettlementCase, card: { id: string }, works: (day: string) => boolean, now: Date) {
  const month = exit.lastDay.slice(0, 7), from = `${month}-01`, to = lastOf(month), first = exit.hiredOn > from ? exit.hiredOn : from
  const all: string[] = []
  for (let day = from; day <= to; day = addDateKeyDays(day, 1)) all.push(day)
  let rows: Awaited<ReturnType<typeof readAttendanceProjectionInTransaction>>["rows"] = []
  try {
    rows = (await readAttendanceProjectionInTransaction(tx, { organizationId, authorizedEmployeeIds: [card.id], query: { from, to, employeeId: card.id, form: "ALL" }, now })).rows
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith("MTM_ATTENDANCE_")) throw error
  }
  const known = new Map(rows.map((row) => [row.date, row])), away = { leave: 0, sick: 0, absent: 0 }
  // A person who works in shifts has working days of their own; without a timesheet the company's calendar says it.
  const working = all.filter((day) => known.get(day)?.isWorkingDay ?? works(day))
  let ahead = 0
  const worked = working.filter((day) => {
    if (day < first || day > exit.lastDay) return false
    const row = known.get(day), kind = row?.dayKind
    if (row?.kind === "ABSENT") { away.absent += 1; return false }
    if (row?.kind === "APPROVED_REQUEST" && kind && !kind.countsAsWorked && kind.unit === "DAYS") {
      if (leaveSpanTone(kind) === "sick") away.sick += 1; else away.leave += 1
      return false
    }
    if (row?.kind === "UPCOMING") ahead += 1
    return true
  })
  const days = new Set(working)
  return { month, monthDays: working.length, workedDays: worked.length, away, ahead, isWork: (day: string) => days.has(day) }
}

/**
 * What the leave taken in the last month comes to: the same rule as in a month of pay, by the average of the months before
 * that leave and the salary of its first day. The unused days are not in it: they are paid by the average alone.
 */
async function takenLeave(tx: Tx, organizationId: string, agentId: string, exit: SettlementCase, last: Awaited<ReturnType<typeof lastMonth>>, known: Omit<Parameters<typeof leaveAverage>[1], "hired">): Promise<SettlementPage["last"]["taken"]> {
  const from = `${last.month}-01`, to = exit.lastDay, rows = await tx.mtmHrmRequest.findMany({ where: { organizationId, agentId, status: "APPROVED", startDate: { lte: dateOf(to) }, endDate: { gte: dateOf(from) } }, orderBy: [{ startDate: "asc" }, { id: "asc" }], take: 50, select: { startDate: true, endDate: true, attendanceDetails: true } })
  const spans = rows.flatMap((row) => {
    const details = AttendanceRequestDetailsSchema.safeParse(row.attendanceDetails)
    return details.success && details.data.unit === "DAYS" && details.data.kind !== "TIME_CORRECTION" && leaveSpanTone(details.data.dayKind) === "leave" ? [{ from: dayOf(row.startDate), to: dayOf(row.endDate) }] : []
  })
  if (!spans.length) return null
  const holidays = await readLeaveHolidays(tx, organizationId), inMonth = spans.map((one) => ({ from: one.from > from ? one.from : from, to: one.to < to ? one.to : to }))
  const parts = leavePartsOf(spans.map((one, index) => ({ from: one.from, days: new Set(leaveChargedDates(inMonth[index].from, inMonth[index].to, holidays)) })), { ...known, works: last.isWork })
  const monthly = leaveAverage(spans[0].from, { ...known, hired: exit.hiredOn }), due = monthly === null || !parts.length ? null : leaveDue(monthly, parts, last.monthDays)
  return due && { days: parts.reduce((sum, one) => sum + one.days, 0), cents: due.cents, name: TAKEN_NAME(inMonth) }
}

/** Approved whole days of illness and of unpaid leave, by the month, and the bonuses both have signed. */
async function aboutMonths(tx: Tx, organizationId: string, agentId: string, months: readonly string[], currency: string, orgCurrency: string): Promise<{ months: SettlementMonthAbout[]; bonuses: Array<{ month: string; number: string; cents: number }> }> {
  const from = `${months[0]}-01`, to = lastOf(months.at(-1)!)
  const requests = await tx.mtmHrmRequest.findMany({ where: { organizationId, agentId, status: "APPROVED", startDate: { lte: dateOf(to) }, endDate: { gte: dateOf(from) } }, take: 500, select: { startDate: true, endDate: true, attendanceDetails: true } })
  const away = new Map(months.map((month) => [month, { sick: new Set<string>(), unpaid: new Set<string>() }]))
  for (const row of requests) {
    const details = AttendanceRequestDetailsSchema.safeParse(row.attendanceDetails)
    if (!details.success || details.data.unit !== "DAYS" || details.data.kind === "TIME_CORRECTION") continue
    const what = leaveSpanTone(details.data.dayKind) === "sick" ? "sick" as const : details.data.dayKind.group === "UNPAID_LEAVE" ? "unpaid" as const : null
    if (what) for (let day = dayOf(row.startDate); day <= dayOf(row.endDate); day = addDateKeyDays(day, 1)) away.get(day.slice(0, 7))?.[what].add(day)
  }
  const papers = await tx.mtmEmployeeSignDocument.findMany({ where: { organizationId, agentId, templateKey: "bonus", sealedFields: { not: null }, signDocument: { envelopes: { some: { status: "completed" } } } }, orderBy: { createdAt: "asc" }, take: 200, select: { orderNumber: true, sealedFields: true } })
  // The order of a bonus is written in the company's own currency.
  const bonuses = currency === orgCurrency ? papers.flatMap((paper) => { const fields = openPaperFields<BonusFields>(organizationId, paper.sealedFields!), sum = templateSum(fields.amount, orgCurrency); return sum ? [{ month: fields.month, number: paper.orderNumber ?? "", cents: sum.cents }] : [] }) : []
  return { bonuses, months: months.map((month) => ({ month, sick: away.get(month)!.sick.size, unpaid: away.get(month)!.unpaid.size, bonuses: bonuses.filter((one) => one.month === month).map(({ number, cents }) => ({ number, cents })) })) }
}

async function readKnown(tx: Tx, organizationId: string, agentId: string, exit: OwnExit, orgCurrency: string, now: Date): Promise<Omit<SettlementPage, "saved" | "version">> {
  const { facts } = exit, who: SettlementCase = { reason: facts.reason, hiredOn: facts.details.hiredOn, lastDay: facts.lastDay, noticeOn: facts.noticeOn }
  const card = await exitCard(tx, organizationId, agentId), final = who.lastDay.slice(0, 7), start = addLeaveMonths(`${final}-01`, -SETTLEMENT_MONTHS)
  const works = await workingDays(tx, organizationId, card, start, lastOf(final)), last = await lastMonth(tx, organizationId, who, card, works, now)
  const pay = await payHistoryOf(tx, organizationId, agentId), currency = pay.salaries.filter((one) => one.from <= who.lastDay).at(-1)?.pay.currency ?? orgCurrency
  const book = (await readLeaveFacts(tx, organizationId, [card], exit.timezone)).facts.get(agentId)!, left = leaveYearsLeft(book, who.lastDay)
  const months = Array.from({ length: SETTLEMENT_MONTHS + 1 }, (_, index) => addLeaveMonths(start, index).slice(0, 7)), about = await aboutMonths(tx, organizationId, agentId, months, currency, orgCurrency)
  const known: SettlementKnown = { exit: who, currency, salaries: pay.salaries, additions: pay.additions, bonuses: about.bonuses, works, last: { monthDays: last.monthDays, workedDays: last.workedDays }, leave: left }
  const taken = await takenLeave(tx, organizationId, agentId, who, last, { pay, currency, works, bonuses: about.bonuses })
  return {
    exit: who, currency, draft: settlementDraft(known, PAPER_NAMES), months: about.months.filter((one) => one.month !== final), last: { month: last.month, away: last.away, ahead: last.ahead, taken },
    leave: { known: left !== null, years: (left?.years ?? []).map(({ from, to, months: whole, spare, earned }) => ({ from, to, months: whole, spare, earned })) },
  }
}

export async function readSettlementPage(actor: AttendanceReviewer, agentId: string, exitId: string, now = new Date()): Promise<SettlementPage> {
  const organizationId = actor.organizationId, orgCurrency = await resolveOrgDefaultCurrency(organizationId)
  return prisma.$transaction(async (tx: Tx) => {
    const exit = await ownExit(tx, actor, agentId, exitId, now, false)
    await requirePayAccess(tx, organizationId, exit.access)
    const known = await readKnown(tx, organizationId, agentId, exit, orgCurrency, now), kept = openSettlement(organizationId, exit.row.settlement)
    const writer = kept && exit.row.settledBy ? await tx.user.findFirst({ where: { organizationId, id: exit.row.settledBy }, select: { name: true, email: true } }) : null
    return {
      ...known, version: exit.row.settledAt?.toISOString() ?? null,
      saved: kept && exit.row.settledAt ? { draft: kept.draft, result: kept.result, on: exit.row.settledAt.toISOString(), by: writer?.name ?? writer?.email ?? null, stale: JSON.stringify(kept.from) !== JSON.stringify(known.draft) } : null,
    }
  }, { timeout: 20_000 }) as Promise<SettlementPage>
}

/** Save the calculation, or take it off so that the accountant writes the sums on the sheet. */
export async function saveSettlement(actor: AttendanceReviewer, agentId: string, exitId: string, raw: unknown, now = new Date()): Promise<{ version: string | null; net: number | null }> {
  const organizationId = actor.organizationId, orgCurrency = await resolveOrgDefaultCurrency(organizationId), sent = raw && typeof raw === "object" ? (raw as { draft?: unknown; version?: unknown; clear?: unknown }) : {}
  return prisma.$transaction(async (tx: Tx) => {
    const exit = await ownExit(tx, actor, agentId, exitId, now, true)
    await requirePayAccess(tx, organizationId, exit.access)
    if (exit.state === "cancelled") refuse("MTM_ATTENDANCE_EXIT_CANCELLED")
    if ((typeof sent.version === "string" ? sent.version : null) !== (exit.row.settledAt?.toISOString() ?? null)) refuse("MTM_ATTENDANCE_SETTLEMENT_STALE")
    const journal = (action: string) => auditExit(tx, organizationId, actor.userId, agentId, action, exitId, { orderNumber: exit.row.orderNumber })
    if (sent.clear === true) {
      await tx.mtmEmploymentExit.update({ where: { id: exitId }, data: { settlement: null, settledBy: null, settledAt: null } })
      await journal("MTM_ATTENDANCE_SETTLEMENT_CLEARED")
      return { version: null, net: null }
    }
    const known = await readKnown(tx, organizationId, agentId, exit, orgCurrency, now), { input, problems } = readSettlementInput(sent.draft, known.exit, known.currency)
    if (problems.length) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_SETTLEMENT_INVALID", `${problems[0].field}:${problems[0].what}`, 400)
    const result = calculateSettlement(input, known.exit)
    if (result.net === null) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_SETTLEMENT_INVALID", "net:required", 400)
    // A save is told from the one before it, even within the same millisecond.
    const at = exit.row.settledAt && exit.row.settledAt >= now ? new Date(exit.row.settledAt.getTime() + 1) : now
    await tx.mtmEmploymentExit.update({ where: { id: exitId }, data: { settlement: sealSettlement(organizationId, { v: 1, currency: known.currency, draft: keptDraft(input), from: known.draft, result }), settledBy: actor.userId, settledAt: at } })
    await journal("MTM_ATTENDANCE_SETTLEMENT_SAVED")
    return { version: at.toISOString(), net: result.net }
  }, { timeout: 20_000 })
}
