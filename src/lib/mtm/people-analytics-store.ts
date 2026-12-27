/**
 * What «People» is counted from (rules: people-analytics.ts): the cards and their employment days, the timesheet, approved
 * leave, approved months of pay. Every reader is the section's own, so a figure here is the figure of its page.
 *
 * Who sees whom is asked anew for each read (currentAttendanceReadActor): HR and an administrator — everybody, a manager's
 * card — its own line. Salaries — only whoever sees them on the card (payAccess). Called inside the tenant's context.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { isPersonnelManager } from "@/lib/mtm/attendance-manager"
import { currentAttendanceReadActor } from "@/lib/mtm/attendance-read-access"
import { readMtmAttendanceReportInTransaction } from "@/lib/mtm/attendance-report-store"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import { leaveTimezone, readLeaveOverview } from "@/lib/mtm/leave-store"
import { DEFAULT_LEAVE_NORM_DAYS } from "@/lib/mtm/leave-year"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { readApprovedPay } from "@/lib/mtm/payroll-store"
import { readPersonnelDeadlines } from "@/lib/mtm/personnel-deadlines-store"
import {
  countPeople, countUnits, countWeekdays, headcount, inRange, leaveClash, monthAfter, monthEnd, monthsUpTo, peopleByMonth, stepsIn,
  type DayMark, type EmploymentStep, type LeaveBar, type PeopleAnalytics, type PeopleCard,
} from "@/lib/mtm/people-analytics"
import { addDays, periodDays, type DayRange, type HomePeriod } from "@/lib/reports/home/period"

type Tx = Prisma.TransactionClient
const SNAPSHOT = { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 20_000 } as const
const PEOPLE_MAX = 5000
/** The company may begin marking a few days into a period: its first working day is rarely the first of the month. */
const BEGAN_LATE_DAYS = 4

export interface PeopleBook {
  today: string
  manages: boolean
  cards: PeopleCard[]
  steps: EmploymentStep[]
  noHireDate: number
  /** The first marked day; null — nobody has marked yet. */
  firstDay: string | null
  marks(range: DayRange): Promise<DayMark[]>
  /** Whether these days may be compared with: the company was marking through them. */
  comparable(range: DayRange): boolean
}

/** The reader's people; null — the section is closed to them. */
export async function openPeopleBook(reviewer: AttendanceReviewer, now = new Date()): Promise<PeopleBook | null> {
  const { organizationId } = reviewer
  const opened = await prisma.$transaction(async (tx: Tx) => {
    const actor = await currentAttendanceReadActor(tx, reviewer), timezone = await leaveTimezone(tx, organizationId)
    const user = await tx.user.findFirst({ where: { id: reviewer.userId, organizationId }, select: { role: true, hiddenModules: true, mtmAttendanceAll: true } })
    const rows = await tx.mtmAgent.findMany({
      where: { organizationId, attendanceExcluded: false, ...ATTENDANCE_TRACKED_CARD_WHERE, ...(actor.scopedAgentIds === null ? {} : { id: { in: [...actor.scopedAgentIds] } }) },
      select: { id: true, name: true, status: true, department: { select: { name: true } }, team: { select: { name: true } } }, orderBy: [{ name: "asc" }, { id: "asc" }], take: PEOPLE_MAX + 1,
    })
    if (rows.length > PEOPLE_MAX) throw new AttendanceRequestError("MTM_ATTENDANCE_PEOPLE_TOO_MANY", 422)
    const ids = rows.map((row) => row.id)
    const events = ids.length ? await tx.$queryRaw<Array<{ agentId: string; kind: string; effectiveAt: Date }>>`SELECT "agentId", kind::text AS kind, "effectiveAt" FROM workforce_employment_events
      WHERE "organizationId" = ${organizationId} AND "agentId" = ANY(${ids}::text[]) ORDER BY "agentId", "effectiveAt", id` : []
    const first = ids.length ? await tx.mtmAgentWorkday.aggregate({ where: { organizationId, agentId: { in: ids } }, _min: { workDate: true } }) : null
    return { timezone, manages: isPersonnelManager(user), rows, events, firstDay: first?._min.workDate?.toISOString().slice(0, 10) ?? null }
  }, SNAPSHOT).catch((error: unknown) => {
    if (error instanceof AttendanceRequestError && (error.status === 403 || error.status === 404)) return null
    throw error
  }) as { timezone: string; manages: boolean; rows: Array<{ id: string; name: string; status: string; department: { name: string } | null; team: { name: string } | null }>; events: Array<{ agentId: string; kind: string; effectiveAt: Date }>; firstDay: string | null } | null
  if (!opened) return null

  const today = currentDateKey(now, opened.timezone)
  // A leaving takes effect the day after the last one: the person still works on it.
  const steps = opened.events.map((event): EmploymentStep => event.kind === "TERMINATION"
    ? { agentId: event.agentId, kind: "out", on: addDays(currentDateKey(event.effectiveAt, opened.timezone), -1) } : { agentId: event.agentId, kind: "in", on: currentDateKey(event.effectiveAt, opened.timezone) })
  const dated = new Set(steps.map((step) => step.agentId)), gone = new Set(steps.filter((step) => step.kind === "out").map((step) => step.agentId))
  // A closed card with no leaving day was added by mistake or switched off: nothing says when it worked.
  const cards = opened.rows.filter((row) => row.status === "ACTIVE" || gone.has(row.id)).map((row): PeopleCard => ({ id: row.id, name: row.name, unit: row.department?.name ?? row.team?.name ?? null }))
  const known = new Set(cards.map((card) => card.id))

  const months = new Map<string, Promise<DayMark[]>>()
  /** A month of the timesheet, read once and kept as its late days and its absences: a year would be too much at one go. */
  const month = (key: string) => {
    let read = months.get(key)
    if (!read) months.set(key, read = prisma.$transaction(async (tx: Tx) => {
      const actor = await currentAttendanceReadActor(tx, reviewer), end = monthEnd(key)
      const report = await readMtmAttendanceReportInTransaction(tx, { organizationId, actor, query: { from: `${key}-01`, to: end < today ? end : today, form: "ALL" }, now })
      return report.rows.flatMap((row): DayMark[] => {
        const unit = row.departmentName ?? row.teamName ?? null, mark = { agentId: row.employeeId, name: row.employeeName, unit, on: row.date }
        if (row.kind === "ABSENT") return row.explanations?.some((one) => one.kind === "ABSENT" && one.status === "ACCEPTED") ? [] : [{ ...mark, kind: "absent" }]
        return (row.lateSeconds ?? 0) > 0 ? [{ ...mark, kind: "late" }] : []
      })
    }, SNAPSHOT) as Promise<DayMark[]>)
    return read
  }
  return {
    today, manages: opened.manages, cards, steps: steps.filter((step) => known.has(step.agentId)), firstDay: opened.firstDay,
    noHireDate: cards.filter((card) => !dated.has(card.id)).length,
    comparable: (range) => opened.firstDay !== null && opened.firstDay <= addDays(range.from, BEGAN_LATE_DAYS),
    async marks(range) {
      if (!opened.firstDay) return []
      const found: DayMark[] = [], from = opened.firstDay > range.from ? opened.firstDay : range.from
      // One after another: the page must not take every connection, nor the process for a whole year of days at once.
      for (let key = from.slice(0, 7); key <= range.to.slice(0, 7) && key <= today.slice(0, 7); key = monthAfter(key, 1)) found.push(...(await month(key)).filter((mark) => inRange(mark.on, { from, to: range.to })))
      return found
    },
  }
}

/** A part closed to this reader is absent; anything else that fails is an error of the page. */
const unlessClosed = async <T>(read: () => Promise<T>): Promise<T | null> => {
  try { return await read() } catch (error) {
    if (error instanceof AttendanceRequestError && error.status === 403) return null
    throw error
  }
}
const LEAVE_DAYS = 30

export async function readPeopleAnalytics(reviewer: AttendanceReviewer, period: HomePeriod, now = new Date()): Promise<PeopleAnalytics | null> {
  const book = await openPeopleBook(reviewer, now)
  if (!book) return null
  const { today, cards, steps, manages } = book, { organizationId } = reviewer, range = periodDays(period, today), byId = new Map(cards.map((card) => [card.id, card]))
  const staff = headcount(cards, steps, today)
  const listed = (kind: EmploymentStep["kind"], days: DayRange) => stepsIn(steps, kind, days).map((step) => ({ ...byId.get(step.agentId)!, on: step.on })).sort((a, b) => b.on.localeCompare(a.on) || a.name.localeCompare(b.name, "az"))

  const year = { from: `${monthAfter(today.slice(0, 7), -11)}-01`, to: today }, leavers = listed("out", year.from < range.now.from ? year : range.now)
  // Why somebody left is HR's: a manager sees that they did.
  const exits: Array<{ agentId: string; reason: string; lastDay: Date }> = manages && leavers.length
    ? await prisma.mtmEmploymentExit.findMany({ where: { organizationId, agentId: { in: leavers.map((one) => one.id) }, cancelledAt: null }, select: { agentId: true, reason: true, lastDay: true } }) : []
  const reasonOf = (id: string, on: string) => exits.find((exit) => exit.agentId === id && exit.lastDay.toISOString().slice(0, 10) === on)?.reason ?? null

  const chart = monthsUpTo(today.slice(0, 7), period === "year" ? 12 : 6)
  let marks: PeopleAnalytics["marks"] = null
  if (book.firstDay) {
    const compared = book.comparable(range.before)
    const [current, earlier, long] = [await book.marks(range.now), compared ? await book.marks(range.before) : [], await book.marks({ from: `${chart[0]}-01`, to: today })]
    const of = (rows: DayMark[], kind: DayMark["kind"]) => rows.filter((mark) => mark.kind === kind), late = of(current, "late"), absent = of(current, "absent"), away = of(long, "absent")
    marks = {
      late: { now: late.length, before: compared ? of(earlier, "late").length : null, units: countUnits(late), weekdays: countWeekdays(late), people: countPeople(late) },
      absent: {
        now: absent.length, before: compared ? of(earlier, "absent").length : null, people: countPeople(absent),
        months: chart.filter((key) => monthEnd(key) >= book.firstDay!).map((key) => ({ month: key, days: away.filter((mark) => mark.on.startsWith(key)).length })),
      },
    }
  }

  const ahead = { from: today, to: addDays(today, LEAVE_DAYS - 1) }
  const leave = await unlessClosed(async () => {
    const overview = await readLeaveOverview(reviewer, ahead, now), who = new Map(overview.people.map((person) => [person.id, person]))
    const bars = overview.spans.filter((span) => span.tone === "leave" && span.status === "APPROVED" && who.has(span.agentId))
      .map((span): LeaveBar => ({ id: span.agentId, name: who.get(span.agentId)!.name, unit: who.get(span.agentId)!.departmentName, from: span.from, to: span.to }))
    const sizes = new Map(countUnits(overview.people.map((person) => ({ unit: person.departmentName }))).flatMap(({ unit, count }) => (unit ? [[unit, count] as [string, number]] : [])))
    // More than a whole year's leave lies unused.
    const norm = overview.norm.days || DEFAULT_LEAVE_NORM_DAYS
    return {
      range: ahead, people: new Set(bars.map((bar) => bar.id)).size, bars, clash: leaveClash(bars, sizes, ahead),
      saved: overview.people.flatMap((person) => (person.balance.state === "READY" && (person.balance.remainingDays ?? 0) > norm ? [{ id: person.id, name: person.name, unit: person.departmentName, days: person.balance.remainingDays! }] : []))
        .sort((a, b) => b.days - a.days || a.name.localeCompare(b.name, "az")),
    }
  })
  const pay = manages ? await unlessClosed(() => readApprovedPay(reviewer, monthsUpTo(today.slice(0, 7), period === "year" ? 13 : 7), now)) : null
  const probation = manages ? await unlessClosed(async () => (await readPersonnelDeadlines(reviewer, {}, now)).deadlines.filter((one) => one.kind === "probation" && one.left >= 0).map((one) => ({ id: one.employee.id, name: one.employee.name, on: one.dueOn }))) : null

  const joined = listed("in", range.now), left = leavers.filter((one) => inRange(one.on, range.now))
  return {
    today, range, manages, staff, yearAgo: headcount(cards, steps, monthEnd(monthAfter(today.slice(0, 7), -12))).length, months: peopleByMonth(cards, steps, today), noHireDate: book.noHireDate,
    joined: { now: joined.length, before: stepsIn(steps, "in", range.before).length, people: listed("in", year) },
    left: { now: left.length, before: stepsIn(steps, "out", range.before).length, people: leavers.map((one) => ({ ...one, reason: reasonOf(one.id, one.on) })) },
    marks, leave, pay, probation,
  }
}
