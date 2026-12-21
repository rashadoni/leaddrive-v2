/**
 * «Kabinetim», step 3b — what the employee sees of the month and of the people around them:
 *
 *   «Tabelim»            the month as the timesheet counts it — the very projection HR's «Tabel» and the employee
 *                        page read (readAttendanceProjectionInTransaction), for this one person, so the kabinet and
 *                        HR never give two different months.
 *   «Əməkdaşlar»         the company's employees: name, job, department and the work phone HR wrote on the card.
 *                        The sign-in phone is the person's own and is shown to nobody here.
 *   «Komandanın təqvimi» who of the person's department (else section, else company) is on leave and when. Only
 *                        leave: a colleague's sick leave or unpaid days are their own business, not the team's.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { addDateKeyDays, currentDateKey } from "@/lib/mtm/mobile-week"
import { requireAttendanceSelf, type AttendanceSelf } from "@/lib/mtm/attendance-self-access"
import { readAttendanceProjectionInTransaction } from "@/lib/mtm/attendance-report-store"
import { summarizeMtmAttendanceRows, type MtmAttendanceDayKind, type MtmAttendanceReportRow } from "@/lib/mtm/attendance-report"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import { AttendanceRequestDetailsSchema, AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { leaveSpanTone } from "@/lib/mtm/leave-store"
import { leaveChargedDates } from "@/lib/mtm/leave-year"

type Tx = Prisma.TransactionClient
type Names = { az: string; ru: string; en: string }

/** How far back «Tabelim» goes: this month and the eleven before it. */
export const KABINET_MONTHS_BACK = 11
/** How far ahead «Komandanın təqvimi» looks. */
export const KABINET_TEAM_LEAVE_DAYS = 92
/** A company directory, not a report: enough for any company the kabinet serves. */
export const KABINET_COLLEAGUES_MAX = 2000

const SICK_KINDS = new Set(["SICK_LEAVE", "UNPAID_SICK"])
const dateOf = (key: string) => new Date(`${key}T00:00:00.000Z`)
const keyOf = (date: Date) => date.toISOString().slice(0, 10)

export interface KabinetMonthDay {
  date: string
  kind: MtmAttendanceDayKind
  /** The company's own name, code and colour of the day (its catalogue of day kinds). */
  dayKind: { key: string; code: string; color: string; group: string; names: Names } | null
  /** A public holiday or a day the company moved, by its name. */
  calendarName: string | null
  isWorkingDay: boolean
  startedAt: string | null
  completedAt: string | null
  workedSeconds: number | null
  expectedSeconds: number
  lateSeconds: number
  earlyLeaveSeconds: number
  /** HR corrected the marks of this day. */
  corrected: boolean
}

export interface KabinetMonth {
  month: string
  /** The months the person may open, newest first. */
  months: string[]
  today: string
  timezone: string
  /** HR closed this month: what is shown is what HR signed off. */
  closed: boolean
  days: KabinetMonthDay[]
  totals: { workedDays: number; workedSeconds: number; lateCount: number; lateSeconds: number; earlyLeaveCount: number; absentCount: number; leaveDays: number; sickDays: number; isComplete: boolean }
}

/** The months «Tabelim» offers: this one and KABINET_MONTHS_BACK before it. */
export function kabinetMonths(today: string): string[] {
  const [year, month] = today.slice(0, 7).split("-").map(Number)
  return Array.from({ length: KABINET_MONTHS_BACK + 1 }, (_, back) => {
    const date = new Date(Date.UTC(year!, month! - 1 - back, 1))
    return date.toISOString().slice(0, 7)
  })
}

function lastDayOf(month: string): string {
  const [year, number] = month.split("-").map(Number)
  return new Date(Date.UTC(year!, number!, 0)).toISOString().slice(0, 10)
}

export function kabinetMonthDay(row: MtmAttendanceReportRow): KabinetMonthDay {
  const kind = row.dayKind
  return {
    date: row.date, kind: row.kind,
    dayKind: kind ? { key: kind.key, code: kind.code, color: kind.color, group: kind.group, names: kind.names } : null,
    calendarName: row.calendarName ?? null, isWorkingDay: row.isWorkingDay,
    startedAt: row.startedAt, completedAt: row.completedAt, workedSeconds: row.workedSeconds,
    expectedSeconds: row.expectedWorkSeconds, lateSeconds: row.lateSeconds ?? 0, earlyLeaveSeconds: row.earlyLeaveSeconds ?? 0,
    corrected: Boolean(row.corrections?.length),
  }
}

/** The totals of the HR employee page («The month so far»), with the same rules for leave and sick days. */
export function kabinetMonthTotals(rows: readonly MtmAttendanceReportRow[]): KabinetMonth["totals"] {
  const summary = summarizeMtmAttendanceRows(rows)
  return {
    workedDays: summary.arrivedCount, workedSeconds: summary.workedSeconds, lateCount: summary.lateCount, lateSeconds: summary.lateSeconds,
    earlyLeaveCount: summary.earlyLeaveCount, absentCount: summary.absentCount,
    leaveDays: rows.filter(row => row.dayKind && ["PAID_LEAVE", "UNPAID_LEAVE"].includes(row.dayKind.group) && !SICK_KINDS.has(row.dayKind.key)).length,
    sickDays: rows.filter(row => row.dayKind && SICK_KINDS.has(row.dayKind.key)).length,
    isComplete: summary.isComplete,
  }
}

/** «Tabelim»: one month of the person's own timesheet; `month` absent = this month. */
export async function readOwnMonth(self: AttendanceSelf, rawMonth: string | null, now = new Date()): Promise<KabinetMonth> {
  return prisma.$transaction(async (tx: Tx) => {
    const timezone = await requireAttendanceSelf(tx, self)
    const today = currentDateKey(now, timezone), months = kabinetMonths(today)
    const month = rawMonth ?? today.slice(0, 7)
    if (!months.includes(month)) throw new AttendanceRequestError("KABINET_MONTH_INVALID", 400)
    const from = `${month}-01`, last = lastDayOf(month)
    const report = await readAttendanceProjectionInTransaction(tx, {
      organizationId: self.organizationId, authorizedEmployeeIds: [self.agentId],
      query: { from, to: last, employeeId: self.agentId, form: "ALL" }, now,
    })
    const rows = report.rows.filter(row => row.employeeId === self.agentId)
    const closed = await tx.mtmAttendanceMonthMember.count({ where: { organizationId: self.organizationId, agentId: self.agentId, month: dateOf(from) } })
    // Days still to come are plan, not timesheet: the totals stop at today, as HR's «month so far» does.
    const counted = rows.filter(row => row.date <= today)
    return { month, months, today, timezone, closed: closed > 0, days: rows.map(kabinetMonthDay), totals: kabinetMonthTotals(counted) }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 })
}

/** The panel's figure: days worked and late arrivals this month; null when the month does not read. */
export async function readOwnMonthFigure(self: AttendanceSelf, now = new Date()): Promise<{ workedDays: number; lateCount: number } | null> {
  try {
    const month = await readOwnMonth(self, null, now)
    return { workedDays: month.totals.workedDays, lateCount: month.totals.lateCount }
  } catch (error) {
    // A refused projection (invalid facts, too large) leaves the tile without its figure; the section says why.
    if (error instanceof AttendanceRequestError || (error instanceof Error && error.message.startsWith("MTM_ATTENDANCE_"))) return null
    throw error
  }
}

// ── «Əməkdaşlar» ───────────────────────────────────────────────────────────────────────────────────────────

export interface KabinetColleague {
  id: string
  name: string
  position: string | null
  department: string | null
  team: string | null
  /** The work phone HR wrote on the card; never the sign-in phone. */
  workPhone: string | null
  /** On leave today: until which day. Only leave — no other reason a colleague is away is told. */
  onLeaveUntil: string | null
  me: boolean
}

export const COLLEAGUE_WHERE = (organizationId: string) => ({ organizationId, status: "ACTIVE" as const, attendanceExcluded: false, ...ATTENDANCE_TRACKED_CARD_WHERE })

/** Leave spans (annual and additional leave, approved, whole days) of these cards that touch [from, to]. */
async function leaveSpans(tx: Tx, organizationId: string, agentIds: readonly string[], from: string, to: string) {
  if (!agentIds.length) return []
  const rows = await tx.mtmHrmRequest.findMany({
    where: { organizationId, agentId: { in: [...agentIds] }, status: "APPROVED", startDate: { lte: dateOf(to) }, endDate: { gte: dateOf(from) }, attendanceDetails: { not: Prisma.DbNull } },
    select: { id: true, agentId: true, startDate: true, endDate: true, attendanceDetails: true },
    orderBy: [{ startDate: "asc" }, { id: "asc" }], take: 2000,
  })
  return rows.flatMap(row => {
    const details = AttendanceRequestDetailsSchema.safeParse(row.attendanceDetails)
    if (!details.success || details.data.unit !== "DAYS" || details.data.kind === "TIME_CORRECTION" || leaveSpanTone(details.data.dayKind) !== "leave") return []
    return [{ id: row.id, agentId: row.agentId, from: keyOf(row.startDate), to: keyOf(row.endDate) }]
  })
}

export async function countColleagues(tx: Tx, self: AttendanceSelf): Promise<number> {
  return tx.mtmAgent.count({ where: COLLEAGUE_WHERE(self.organizationId) })
}

export async function readColleagues(self: AttendanceSelf, now = new Date()): Promise<{ today: string; people: KabinetColleague[]; capped: boolean }> {
  return prisma.$transaction(async (tx: Tx) => {
    const timezone = await requireAttendanceSelf(tx, self)
    const today = currentDateKey(now, timezone)
    const cards = await tx.mtmAgent.findMany({
      where: COLLEAGUE_WHERE(self.organizationId),
      select: { id: true, name: true, position: true, workPhone: true, department: { select: { name: true } }, team: { select: { name: true } } },
      orderBy: [{ name: "asc" }, { id: "asc" }], take: KABINET_COLLEAGUES_MAX + 1,
    })
    const shown = cards.slice(0, KABINET_COLLEAGUES_MAX)
    const away = new Map<string, string>()
    for (const span of await leaveSpans(tx, self.organizationId, shown.map(card => card.id), today, today)) {
      if (span.from <= today && span.to >= today && (away.get(span.agentId) ?? "") < span.to) away.set(span.agentId, span.to)
    }
    return {
      today, capped: cards.length > KABINET_COLLEAGUES_MAX,
      people: shown.map(card => ({ id: card.id, name: card.name, position: card.position ?? null, department: card.department?.name ?? null, team: card.team?.name ?? null,
        workPhone: card.workPhone ?? null, onLeaveUntil: away.get(card.id) ?? null, me: card.id === self.agentId })),
    }
  }, { timeout: 15_000 })
}

// ── «Komandanın təqvimi» ───────────────────────────────────────────────────────────────────────────────────

export interface KabinetTeamLeave {
  today: string
  to: string
  /** Whose leave is shown: the person's department, else their section, else the whole company. */
  unit: { kind: "department" | "team" | "company"; name: string | null }
  spans: Array<{ id: string; agentId: string; name: string; position: string | null; from: string; to: string; days: number; me: boolean }>
}

export async function readTeamLeave(self: AttendanceSelf, now = new Date()): Promise<KabinetTeamLeave> {
  return prisma.$transaction(async (tx: Tx) => {
    const timezone = await requireAttendanceSelf(tx, self)
    const today = currentDateKey(now, timezone), to = addDateKeyDays(today, KABINET_TEAM_LEAVE_DAYS)
    const me = await tx.mtmAgent.findFirst({ where: { organizationId: self.organizationId, id: self.agentId }, select: { departmentId: true, teamId: true, department: { select: { name: true } }, team: { select: { name: true } } } })
    const unit: KabinetTeamLeave["unit"] = me?.departmentId ? { kind: "department", name: me.department?.name ?? null }
      : me?.teamId ? { kind: "team", name: me.team?.name ?? null } : { kind: "company", name: null }
    const cards = await tx.mtmAgent.findMany({
      where: { ...COLLEAGUE_WHERE(self.organizationId), ...(me?.departmentId ? { departmentId: me.departmentId } : me?.teamId ? { teamId: me.teamId } : {}) },
      select: { id: true, name: true, position: true }, take: KABINET_COLLEAGUES_MAX,
    })
    const byId = new Map(cards.map(card => [card.id, card]))
    const spans = (await leaveSpans(tx, self.organizationId, cards.map(card => card.id), today, to)).map(span => {
      const card = byId.get(span.agentId)!
      // Calendar days of the leave, as the order counts them; holidays are not deducted here — this is who is away, not a balance.
      return { ...span, name: card.name, position: card.position ?? null, days: leaveChargedDates(span.from, span.to, new Set()).length, me: span.agentId === self.agentId }
    })
    return { today, to, unit, spans }
  }, { timeout: 15_000 })
}
