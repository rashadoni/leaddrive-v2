import { createHash, randomUUID } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { withJobLease } from "@/lib/cron/job-lease"
import { MTM_DEMO_PULSE_FEATURE } from "@/lib/mtm/demo-pulse-plan"
import { addDateKeyDays, currentDateKey, localDateKeyToUtc } from "@/lib/mtm/mobile-week"
import { readAttendanceDayKinds } from "@/lib/mtm/attendance-day-kind-store"
import { recordAttendanceInitialHire } from "@/lib/mtm/attendance-employee-store"
import { readAttendanceFeature } from "@/lib/mtm/attendance-feature"
import { issueAttendancePersonnelNumbers } from "@/lib/mtm/attendance-personnel-number"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { readAttendanceRules } from "@/lib/mtm/attendance-rule-store"
import { attendanceRuleForDate, type MtmAttendanceRule } from "@/lib/mtm/attendance-rules"
import { saveAnnouncement } from "@/lib/mtm/announcements-store"
import { createEmploymentChange, readEmploymentTerms, signChangeOnPaper, writeFirstPay } from "@/lib/mtm/employment-changes-store"
import { changeHandover, createEmploymentExit, readExitPage, signExitOnPaper } from "@/lib/mtm/employment-exits-store"
import { saveInstruction, savePosition } from "@/lib/mtm/positions-store"
import { issueCertificate, readCertificatesPage } from "@/lib/mtm/certificates-store"
import { meetingSlots } from "@/lib/mtm/hiring"
import { addCandidate, changeCandidate, readHiringSwitch, saveVacancy, stepCandidate } from "@/lib/mtm/hiring-store"
import { dossierBody, type EmployeeDossier } from "@/lib/mtm/employee-dossier"
import { readEmployeeDossierView, saveEmployeeDossier } from "@/lib/mtm/employee-dossier-store"
import { saveOwnFileAnswer, sendOwnFileAnswers, startOwnFileChange } from "@/lib/mtm/file-requests-store"
import { changeProperty, issueProperty } from "@/lib/mtm/employee-property-store"
import { issueLeaveOrder, readLeaveOrders } from "@/lib/mtm/leave-orders"
import { leaveTimezone, readLeaveFacts, readLeaveHolidays, saveLeaveEntitlement } from "@/lib/mtm/leave-store"
import { leaveBalance, leaveChargedDates } from "@/lib/mtm/leave-year"
import {
  demoDossier, demoFirstDay, demoLeaveOpening, demoSomebodyAway, demoWaitingRequest, demoYear, isPersonnelDemoCode, personnelDemoCode, planDemoDay,
  PERSONNEL_DEMO_ANNOUNCEMENTS, PERSONNEL_DEMO_ASKED, PERSONNEL_DEMO_CERTIFICATES, PERSONNEL_DEMO_CHANGES, PERSONNEL_DEMO_DEADLINES, PERSONNEL_DEMO_EXIT, PERSONNEL_DEMO_INSTRUCTIONS, PERSONNEL_DEMO_MOVED, PERSONNEL_DEMO_PEOPLE, PERSONNEL_DEMO_POSITIONS, PERSONNEL_DEMO_PREFIX, PERSONNEL_DEMO_PROPERTY, PERSONNEL_DEMO_VACANCIES, PERSONNEL_DEMO_START, type DemoAbsence, type DemoDay, type DemoPerson,
} from "@/lib/mtm/personnel-demo-plan"
import { localDateTimeToUtc } from "@/lib/timezone"
import { applyMtmWorkdayEvent, WORKFORCE_ATTENDANCE_REVIEW_POLICY_VERSION } from "@/lib/mtm/workday"

/**
 * The staff of the demonstration company (owner, 2026-12-22: «заполнишь тенант leaddrive сотрудниками и демо данными,
 * чтоб можно было показывать и анализировать»). LeadDrive Inc. is the company that is shown to customers and already
 * lives a field day of its own (demo-pulse.ts, owner 2026-09-22); this gives its Kadr uçotu sixteen invented people:
 * their cards and personal files, every working day since 1 September, leave with orders, requests that wait for a
 * decision, explanations and announcements — and then, on every tick, whatever of today the clock has passed.
 *
 * Safety, in order:
 * - One company, named here AND flagged `mtm-demo-pulse` by hand. No customer has the flag; a customer who got it by
 *   mistake would still not be on the list.
 * - Only cards made here are ever written to (`externalCode` begins with `personnel-demo:`). Real people of the
 *   company, their days and their requests are not touched. A person HR dismissed, excluded or deleted stays so.
 * - Nobody receives anything: the invented people have no phone, no email, no CRM user and no device; requests and
 *   decisions are written without notices, announcements without a push, and the reminder job passes them by.
 *
 * A finished day cannot be deleted — the database keeps working time (workforce_guard_completed_workday). So an
 * invented person with days can be dismissed, not erased.
 */
export const PERSONNEL_DEMO_SLUGS = ["leaddrive"] as const
/** `mtm_settings` row that remembers what was made once: a person HR deleted or an announcement taken down does not come back. */
export const PERSONNEL_DEMO_STATE_KEY = "personnelDemo"
/** A tick fills what a stopped scheduler missed; the whole history is written once per person. */
const CATCH_UP_DAYS = 45
/** Leave and trips are agreed this long ahead. */
const AHEAD_DAYS = 35
const WAITING_REQUESTS = 3

type Tx = Prisma.TransactionClient
type State = { people: string[]; extras: boolean; positions: boolean; exits: boolean; papers: boolean; files: boolean; hiring: string[] | null }
type Card = { id: string; person: DemoPerson }
export type PersonnelDemoResult = { state: "off" | "no_admin" | "ready"; created: number; days: number; marks: number; absences: number; waiting: number; orders: number; positions: number; exits: number; papers: number; candidates: number }

const dayDate = (key: string) => new Date(`${key}T00:00:00.000Z`)
const keyOf = (value: Date) => value.toISOString().slice(0, 10)
const sha = (text: string) => createHash("sha256").update(text).digest("hex")
/** The same UUID for the same thing: a repeated run finds what it wrote. */
export function demoUuid(text: string): string {
  const hex = sha(`${PERSONNEL_DEMO_PREFIX}${text}`)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}
const workdayIdOf = (person: DemoPerson, date: string) => `${PERSONNEL_DEMO_PREFIX}${person.key}:${date}`

async function readState(organizationId: string): Promise<State> {
  const row = await prisma.mtmSetting.findUnique({ where: { organizationId_key: { organizationId, key: PERSONNEL_DEMO_STATE_KEY } }, select: { value: true } })
  const value = (row?.value ?? {}) as Partial<State>
  return { people: Array.isArray(value.people) ? value.people.filter((one) => typeof one === "string") : [], extras: value.extras === true, positions: value.positions === true, exits: value.exits === true, papers: value.papers === true, files: value.files === true, hiring: Array.isArray(value.hiring) ? value.hiring.filter((one) => typeof one === "string") : null }
}
async function writeState(organizationId: string, state: State) {
  const value = { people: state.people, extras: state.extras, positions: state.positions, exits: state.exits, papers: state.papers, files: state.files, ...(state.hiring ? { hiring: state.hiring } : {}) }
  await prisma.mtmSetting.upsert({ where: { organizationId_key: { organizationId, key: PERSONNEL_DEMO_STATE_KEY } }, create: { organizationId, key: PERSONNEL_DEMO_STATE_KEY, value }, update: { value } })
}

/** The company's department of this name, made if there is none. */
async function departmentId(tx: Tx, organizationId: string, name: string): Promise<string> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${PERSONNEL_DEMO_PREFIX}departments:${organizationId}`}, 0))`
  const found = await tx.mtmDepartment.findFirst({ where: { organizationId, name: { equals: name, mode: "insensitive" } }, select: { id: true }, orderBy: { id: "asc" } })
  return (found ?? await tx.mtmDepartment.create({ data: { organizationId, name }, select: { id: true } })).id
}

/** The card, the hire date, the leave used before, the personal file — each once, so a run cut short is finished by the next. */
async function ensurePerson(actor: AttendanceReviewer, person: DemoPerson, timezone: string): Promise<boolean> {
  const { organizationId } = actor, externalCode = personnelDemoCode(person), firstDay = demoFirstDay(person)
  const since = new Date(localDateKeyToUtc(firstDay, timezone).getTime() + 9 * 3_600_000)
  const made = await prisma.$transaction(async (tx: Tx) => {
    const card = await tx.mtmAgent.findFirst({ where: { organizationId, externalCode }, select: { id: true } })
    if (card) return { id: card.id, created: false }
    const { id } = await tx.mtmAgent.create({ data: { organizationId, externalCode, name: person.name, position: person.position, departmentId: await departmentId(tx, organizationId, person.department),
      workPhone: `Daxili ${person.extension}`, role: "EMPLOYEE", status: "ACTIVE", attendanceParticipant: true, canPlanOwnRoutes: false, canSelfPublishRoutes: false, createdAt: since }, select: { id: true } })
    await recordAttendanceInitialHire(tx, actor, id, person.hired, timezone)
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId: id, entity: "agent", entityId: id, action: "MTM_ATTENDANCE_EMPLOYEE_CREATED",
      metadataKind: "mtm_attendance_employment", newData: { source: "personnel_demo", position: person.position, hireDate: person.hired } } })
    await issueAttendancePersonnelNumbers(tx, { organizationId, actorUserId: actor.userId, agentIds: [id] })
    return { id, created: true }
  }, { timeout: 15_000 })
  if (person.hired < PERSONNEL_DEMO_START) {
    const [kept] = await prisma.$queryRaw<Array<{ count: number }>>`SELECT count(*)::int AS count FROM mtm_leave_entitlements WHERE "organizationId" = ${organizationId} AND "agentId" = ${made.id}`
    if (!kept?.count) await saveLeaveEntitlement(actor, { requestId: demoUuid(`${person.key}:entitlement`), agentId: made.id, expectedVersion: 0, baseDays: null, extraDays: person.child ? 2 : 0,
      opening: demoLeaveOpening(person), reason: "LeadDrive-a keçid günü qalıq" }, since)
  }
  if (!(await prisma.mtmEmployeeDossier.count({ where: { organizationId, agentId: made.id } }))) await saveEmployeeDossier(actor, made.id, demoDossier(person))
  return made.created
}

type Clock = { organizationId: string; timezone: string; now: Date; today: string }
type Absent = { from: string; to: string }
type RequestRow = { status: string; startDate: Date; endDate: Date; attendanceDetails: unknown }
type DayRow = { id: string; workDate: Date; status: string }

/** What a person asked for and got, or still asks: the plan works around it, whoever wrote it. */
async function requestsOf(clock: Clock, agentId: string, from: string): Promise<RequestRow[]> {
  return prisma.mtmHrmRequest.findMany({ where: { organizationId: clock.organizationId, agentId, status: { in: ["PENDING", "APPROVED"] }, type: { in: ["LEAVE", "ABSENCE"] }, endDate: { gte: dayDate(from) } },
    select: { status: true, startDate: true, endDate: true, attendanceDetails: true } })
}

/** Write one request the way the phone app does; an approved one is then decided, as a person would. */
async function writeRequest(actor: AttendanceReviewer, clock: Clock, card: Card, absence: DemoAbsence, key: string, submittedAt: Date, decidedAt: Date | null): Promise<string | null> {
  const { organizationId } = actor, clientRequestId = demoUuid(key)
  const dayKind = (await readAttendanceDayKinds(organizationId)).items.find((item) => item.key === absence.kind && !item.archived)
  if (!dayKind) return null
  return prisma.$transaction(async (tx: Tx) => {
    if (await tx.mtmHrmRequest.findFirst({ where: { organizationId, agentId: card.id, clientRequestId }, select: { id: true } })) return null
    const { id } = await tx.mtmHrmRequest.create({ data: { id: demoUuid(`${key}:id:${organizationId}`), organizationId, agentId: card.id, clientRequestId, type: absence.kind === "ANNUAL_LEAVE" ? "LEAVE" : "ABSENCE",
      startDate: dayDate(absence.from), endDate: dayDate(absence.to), reason: absence.reason, submittedAt, createdAt: submittedAt,
      attendanceDetails: { version: 1, kind: absence.kind, unit: "DAYS", startTime: null, endTime: null, timezone: clock.timezone, dayKind, attachmentIds: [], submissionHash: sha(`${key}:${JSON.stringify(absence)}`) } as Prisma.InputJsonValue },
      select: { id: true } })
    if (decidedAt) await tx.mtmHrmRequest.update({ where: { id }, data: { status: "APPROVED", decidedAt, decidedByUserId: actor.userId } })
    return id
  })
}

/** The year's leave, illnesses and trips as they come due: the past ones at once, the coming ones five weeks ahead, an illness on its morning. */
async function ensureAbsences(actor: AttendanceReviewer, clock: Clock, cards: readonly Card[]): Promise<number> {
  let written = 0
  const horizon = addDateKeyDays(clock.today, AHEAD_DAYS)
  for (const card of cards) {
    const firstDay = demoFirstDay(card.person)
    const planned = Array.from({ length: Number(horizon.slice(0, 4)) - Number(firstDay.slice(0, 4)) + 1 }, (_, index) => Number(firstDay.slice(0, 4)) + index)
      .flatMap((year) => demoYear(card.person, year).map((absence, index) => ({ absence, key: `${card.person.key}:${year}:${index}` })))
      .filter(({ absence }) => absence.from >= firstDay && absence.from <= (absence.kind === "SICK_LEAVE" ? clock.today : horizon))
    if (!planned.length) continue
    const rows: Array<{ clientRequestId: string }> = await prisma.mtmHrmRequest.findMany({ where: { organizationId: clock.organizationId, agentId: card.id, clientRequestId: { in: planned.map(({ key }) => demoUuid(key)) } }, select: { clientRequestId: true } })
    const done = new Set(rows.map((row) => row.clientRequestId))
    for (const { absence, key } of planned) {
      if (done.has(demoUuid(key))) continue
      const others = await requestsOf(clock, card.id, absence.from)
      if (others.some((row) => keyOf(row.startDate) <= absence.to && keyOf(row.endDate) >= absence.from)) continue
      if (absence.kind === "ANNUAL_LEAVE") {
        // Nobody is let on leave they have not earned: the first six months, and a balance that would go below zero.
        const enough = await prisma.$transaction(async (tx: Tx) => {
          const own = await tx.mtmAgent.findFirstOrThrow({ where: { organizationId: clock.organizationId, id: card.id }, select: { id: true, createdAt: true } })
          const book = await readLeaveFacts(tx, clock.organizationId, [own], clock.timezone), balance = leaveBalance(book.facts.get(card.id)!, absence.from, clock.today)
          const eligible = leaveBalance(book.facts.get(card.id)!, absence.from).eligibleFrom === null
          return balance.state === "READY" && eligible && (balance.remainingDays ?? 0) >= leaveChargedDates(absence.from, absence.to, book.holidays).length
        })
        if (!enough) continue
      }
      const asked = absence.kind === "SICK_LEAVE" ? absence.from : addDateKeyDays(absence.from, absence.kind === "ANNUAL_LEAVE" ? -16 : -3)
      const submitted = Math.min(localDateKeyToUtc(asked < firstDay ? firstDay : asked, clock.timezone).getTime() + (absence.kind === "SICK_LEAVE" ? 8 : 11) * 3_600_000, clock.now.getTime() - 60_000)
      if (await writeRequest(actor, clock, card, absence, key, new Date(submitted), new Date(Math.min(submitted + 5 * 3_600_000, clock.now.getTime())))) written += 1
    }
  }
  return written
}

/**
 * A working day with everybody in the office: before it begins, one person is let off. Decided for the whole history
 * when the company is filled, then for each new day — never of somebody already at work.
 */
async function ensureSomebodyAway(actor: AttendanceReviewer, clock: Clock, cards: readonly Card[], rules: readonly MtmAttendanceRule[], holidays: ReadonlySet<string>): Promise<number> {
  const { organizationId } = actor, ids = cards.map((card) => card.id)
  if (!ids.length) return 0
  const from = await prisma.mtmAgentWorkday.count({ where: { organizationId, agentId: { in: ids } } }) ? clock.today : PERSONNEL_DEMO_START
  const requests: Array<RequestRow & { agentId: string }> = await prisma.mtmHrmRequest.findMany({ where: { organizationId, agentId: { in: ids }, status: { in: ["PENDING", "APPROVED"] }, type: { in: ["LEAVE", "ABSENCE"] }, endDate: { gte: dayDate(addDateKeyDays(from, -3)) } },
    select: { agentId: true, status: true, startDate: true, endDate: true, attendanceDetails: true } })
  const taken = requests.map((row) => ({ agentId: row.agentId, from: keyOf(row.startDate), to: keyOf(row.endDate), away: isAway(row) }))
  const today: Array<{ agentId: string }> = await prisma.mtmAgentWorkday.findMany({ where: { organizationId, agentId: { in: ids }, workDate: dayDate(clock.today) }, select: { agentId: true } })
  const busy = new Set(today.map((row) => row.agentId))
  let written = 0
  for (let date: string = from; date <= clock.today; date = addDateKeyDays(date, 1)) {
    if (holidays.has(date) || attendanceRuleForDate(rules, date).weekendDays.includes(dayDate(date).getUTCDay())) continue
    if (taken.some((one) => one.away && one.from <= date && one.to >= date)) continue
    const chosen = demoSomebodyAway(date, cards.filter((card) => card.person.hired < date && !(date === clock.today && busy.has(card.id))
      && !taken.some((one) => one.agentId === card.id && one.from <= addDateKeyDays(date, 4) && one.to >= addDateKeyDays(date, -2))).map((card) => card.person))
    const card = chosen && cards.find((one) => one.person.key === chosen.person.key)
    if (!chosen || !card) continue
    const asked = new Date(Math.min(localDateKeyToUtc(date, clock.timezone).getTime() + 7.5 * 3_600_000, clock.now.getTime() - 60_000))
    if (!(await writeRequest(actor, clock, card, chosen.absence, `away:${date}`, asked, new Date(Math.min(asked.getTime() + 20 * 60_000, clock.now.getTime()))))) continue
    taken.push({ agentId: card.id, from: chosen.absence.from, to: chosen.absence.to, away: true })
    written += 1
  }
  return written
}

/** Something always waits for the person who opens the page; one nobody decided is let through on the eve of its day. */
async function ensureWaiting(actor: AttendanceReviewer, clock: Clock, cards: readonly Card[]): Promise<number> {
  const { organizationId } = actor, ids = cards.map((card) => card.id)
  await prisma.mtmHrmRequest.updateMany({ where: { organizationId, agentId: { in: ids }, status: "PENDING", startDate: { lte: dayDate(addDateKeyDays(clock.today, 1)) } },
    data: { status: "APPROVED", decidedAt: clock.now, decidedByUserId: actor.userId } })
  let waiting = await prisma.mtmHrmRequest.count({ where: { organizationId, agentId: { in: ids }, status: "PENDING" } }), written = 0
  for (let slot = 0; slot < WAITING_REQUESTS * 3 && waiting < WAITING_REQUESTS; slot += 1) {
    const chosen = demoWaitingRequest(clock.today, slot, cards.map((card) => card.person).filter((person) => person.hired < addDateKeyDays(clock.today, -210)))
    const card = chosen && cards.find((one) => one.person.key === chosen.person.key)
    if (!chosen || !card) continue
    if ((await requestsOf(clock, card.id, addDateKeyDays(chosen.absence.from, -7))).some((row) => keyOf(row.startDate) <= addDateKeyDays(chosen.absence.to, 7))) continue
    // Every request of a day takes its own minute of it, before now.
    const submittedAt = new Date(clock.now.getTime() - (WAITING_REQUESTS * 3 - slot) * 17 * 60_000)
    if (await writeRequest(actor, clock, card, chosen.absence, `waiting:${clock.today}:${slot}`, submittedAt, null)) { written += 1; waiting += 1 }
  }
  return written
}

/** A whole day away: no marks. Someone working from home marks the day as everybody does. */
function isAway(row: RequestRow): boolean {
  const details = row.attendanceDetails as { kind?: string; unit?: string; dayKind?: { key?: string } } | null
  return row.status === "APPROVED" && details?.unit === "DAYS" && details.kind !== "REMOTE_WORK" && details.dayKind?.key !== "REMOTE_WORK"
}
const covers = (absences: readonly Absent[], date: string) => absences.some((one) => one.from <= date && one.to >= date)
const momentOf = (date: string, minute: number, timezone: string, second: number) => new Date(localDateKeyToUtc(date, timezone).getTime() + minute * 60_000 + second * 1000)

/** Every working day that has passed and has nothing written; then today, as far as the clock has come. */
async function ensureDays(clock: Clock, cards: readonly Card[], rules: readonly MtmAttendanceRule[], holidays: ReadonlySet<string>): Promise<{ days: number; marks: number }> {
  const { organizationId, timezone, now, today } = clock
  let days = 0, marks = 0
  for (const card of cards) {
    const firstDay = demoFirstDay(card.person), known = await prisma.mtmAgentWorkday.count({ where: { organizationId, agentId: card.id } })
    const catchUp = addDateKeyDays(today, -CATCH_UP_DAYS), from = known && catchUp > firstDay ? catchUp : firstDay
    if (from > today) continue
    const rows: DayRow[] = await prisma.mtmAgentWorkday.findMany({ where: { organizationId, agentId: card.id, workDate: { gte: dayDate(from) } }, select: { id: true, workDate: true, status: true } })
    const written = new Map(rows.map((row) => [keyOf(row.workDate), row]))
    const away = (await requestsOf(clock, card.id, from)).filter(isAway).map((row) => ({ from: keyOf(row.startDate), to: keyOf(row.endDate) }))
    const planOf = (date: string): DemoDay | null => {
      const rule = attendanceRuleForDate(rules, date)
      if (rule.weekendDays.includes(dayDate(date).getUTCDay()) || holidays.has(date) || covers(away, date)) return null
      return planDemoDay(card.person, date, rule)
    }
    const at = (date: string, minute: number, index: number) => momentOf(date, minute, timezone, (card.person.key.charCodeAt(2) * 7 + index * 13 + minute) % 60)

    const workdays: Prisma.MtmAgentWorkdayCreateManyInput[] = [], events: Prisma.MtmAgentWorkdayEventCreateManyInput[] = []
    for (let date = from; date < today; date = addDateKeyDays(date, 1)) {
      if (written.has(date)) continue
      const plan = planOf(date)
      if (!plan) continue
      const id = workdayIdOf(card.person, date), moments = plan.marks.map((mark, index) => at(date, mark.minute, index))
      const paused = plan.pausedMinutes ? Math.round((moments[2].getTime() - moments[1].getTime()) / 1000) : 0
      workdays.push({ id, organizationId, agentId: card.id, workDate: dayDate(date), status: "COMPLETED", startedAt: moments[0], completedAt: moments[moments.length - 1], totalPausedSeconds: paused })
      plan.marks.forEach((mark, index) => {
        const moment = moments[index], received = new Date(moment.getTime() + 1500), key = `${id}:${mark.type.toLowerCase()}`
        events.push({ id: key, clientEventId: key, organizationId, agentId: card.id, workdayId: id, type: mark.type, occurredAt: moment, claimedAt: moment, capturedAt: moment, queuedAt: moment,
          serverReceivedAt: received, appliedAt: received, schemaVersion: 1 })
      })
    }
    // A person's history is written whole or not at all: half of one would read as absences.
    if (workdays.length) await prisma.$transaction(async (tx: Tx) => { await tx.mtmAgentWorkday.createMany({ data: workdays }); await tx.mtmAgentWorkdayEvent.createMany({ data: events }) }, { timeout: 60_000 })
    days += workdays.length

    const plan = planOf(today), own = written.get(today), id = workdayIdOf(card.person, today)
    // Somebody recorded this day already: the demo steps aside.
    if (!plan || (own && own.id !== id)) continue
    for (const [index, mark] of plan.marks.entries()) {
      const moment = at(today, mark.minute, index), key = `${id}:${mark.type.toLowerCase()}`
      if (moment > now) break
      if (await prisma.mtmAgentWorkdayEvent.findFirst({ where: { organizationId, agentId: card.id, clientEventId: key }, select: { id: true } })) continue
      const received = new Date(moment.getTime() + 1500)
      const result = await prisma.$transaction((tx: Tx) => applyMtmWorkdayEvent(tx, { organizationId, agentId: card.id }, {
        action: mark.type, workdayId: id, clientEventId: key, occurredAt: moment, claimedAt: moment, capturedAt: moment, queuedAt: moment, serverReceivedAt: received, schemaVersion: 2,
        attendanceReview: { state: "NOT_REQUIRED", reasonCode: null, policyVersion: WORKFORCE_ATTENDANCE_REVIEW_POLICY_VERSION, claimAgeSeconds: 0 },
        workDateKey: today, latitude: null, longitude: null, accuracy: null, note: null,
      }))
      if (result.status !== "ok") break
      marks += 1
    }
  }
  return { days, marks }
}

/** Once, when the company is filled: orders for the leave already taken, a few explanations, three announcements. */
async function ensureExtras(actor: AttendanceReviewer, clock: Clock, cards: readonly Card[], rules: readonly MtmAttendanceRule[]): Promise<number> {
  const { organizationId } = actor, people = new Map(cards.map((card) => [card.id, card.person]))
  let orders = 0
  const taken: Array<{ id: string; startDate: Date; submittedAt: Date }> = await prisma.mtmHrmRequest.findMany({ where: { organizationId, agentId: { in: [...people.keys()] }, status: "APPROVED", type: "LEAVE", startDate: { lte: dayDate(addDateKeyDays(clock.today, 5)) } },
    select: { id: true, startDate: true, submittedAt: true }, orderBy: [{ startDate: "asc" }, { id: "asc" }] })
  for (const leave of taken) {
    const issued = addDateKeyDays(keyOf(leave.startDate), -7), asked = currentDateKey(leave.submittedAt, clock.timezone)
    await issueLeaveOrder(actor, { leaveRequestId: leave.id, number: (await readLeaveOrders(actor, clock.now)).nextNumber, issuedOn: issued > asked ? (issued < clock.today ? issued : clock.today) : asked }, clock.now)
    orders += 1
  }

  // The three latest late arrivals: one answered and accepted, one answered, one only asked.
  const recent: Array<{ agentId: string; workDate: Date }> = await prisma.mtmAgentWorkday.findMany({ where: { organizationId, agentId: { in: [...people.keys()] }, workDate: { gte: dayDate(addDateKeyDays(clock.today, -30)), lt: dayDate(clock.today) } },
    select: { agentId: true, workDate: true }, orderBy: [{ workDate: "desc" }, { agentId: "asc" }] })
  const late = recent.map((row) => { const date = keyOf(row.workDate), rule = attendanceRuleForDate(rules, date); return { agentId: row.agentId, date, minutes: planDemoDay(people.get(row.agentId)!, date, rule)?.lateMinutes ?? 0, grace: rule.lateGraceMinutes } })
    .filter((row) => row.minutes > row.grace + 5).slice(0, 3)
  for (const [index, row] of late.entries()) {
    const asked = momentOf(row.date, 15 * 60 + 20, clock.timezone, 0), answered = new Date(asked.getTime() + 95 * 60_000), decided = new Date(answered.getTime() + 40 * 60_000)
    await prisma.mtmAttendanceExplanation.create({ data: { id: demoUuid(`explanation:${organizationId}:${row.agentId}:${row.date}`), organizationId, agentId: row.agentId, workDate: dayDate(row.date), kind: "LATE", lateMinutes: row.minutes,
      requestedByUserId: actor.userId, requestedAt: asked, status: ["REQUESTED", "ANSWERED", "ACCEPTED"][index],
      ...(index > 0 ? { answer: ["", "Yolda tıxac var idi, 28 May tərəfdən gəlirdim.", "Uşağı həkimə apardım, səhər rəhbərə yazmışdım."][index], answeredAt: answered } : {}),
      ...(index > 1 ? { decidedByUserId: actor.userId, decidedAt: decided } : {}) } })
  }

  for (const { title, body, pinned, department } of PERSONNEL_DEMO_ANNOUNCEMENTS) {
    const unit = department ? await prisma.mtmDepartment.findFirst({ where: { organizationId, name: { equals: department, mode: "insensitive" } }, select: { id: true }, orderBy: { id: "asc" } }) : null
    await saveAnnouncement(actor, null, { title, body, pinned, departmentId: unit?.id ?? null, notify: false }, clock.now)
  }
  return orders
}

/** Once: the staff list of the invented people, what each of them earns, two job descriptions and three changes with their orders. Nothing is sent: every paper is «signed by hand». */
async function ensurePositions(actor: AttendanceReviewer, clock: Clock, cards: readonly Card[]): Promise<number> {
  const { organizationId } = actor, payOf = (position: string) => PERSONNEL_DEMO_POSITIONS[position]?.pay ?? null
  const units = new Map((await prisma.mtmAgent.findMany({ where: { organizationId, id: { in: cards.map((card) => card.id) } }, select: { id: true, departmentId: true } })).map((row: { id: string; departmentId: string | null }) => [row.id, row.departmentId]))
  let made = 0
  for (const position of new Set(cards.map((card) => card.person.position))) {
    const people = cards.filter((card) => card.person.position === position), departmentId = units.get(people[0].id) ?? null
    // The company may have a list of its own by now: a place it already has stays as it is.
    if (await prisma.mtmPosition.findFirst({ where: { organizationId, archivedAt: null, name: { equals: position, mode: "insensitive" } }, select: { id: true } })) continue
    const saved = await savePosition(actor, null, { name: position, departmentId, teamId: null, headcount: Math.max(people.length, PERSONNEL_DEMO_POSITIONS[position]?.places ?? 1), pay: payOf(position) })
    made += 1
    const text = PERSONNEL_DEMO_INSTRUCTIONS[position]
    if (text) await saveInstruction(actor, saved.id, text, null)
  }
  const written = new Set((await prisma.mtmEmploymentChange.findMany({ where: { organizationId, agentId: { in: cards.map((card) => card.id) } }, select: { agentId: true } })).map((row: { agentId: string }) => row.agentId))
  const unpaid = cards.filter((card) => !written.has(card.id) && payOf(card.person.position))
  for (const from of new Set(unpaid.map((card) => demoFirstDay(card.person)))) {
    await writeFirstPay(actor, { from, people: unpaid.filter((card) => demoFirstDay(card.person) === from).map((card) => ({ agentId: card.id, pay: payOf(card.person.position) })) }, clock.now)
  }
  const deps = { baseUrl: "", actor: { userId: actor.userId, ip: null, ua: null }, now: clock.now }
  for (const plan of PERSONNEL_DEMO_CHANGES) {
    const card = unpaid.find((one) => one.person.key === plan.person), other = plan.actingFor ? cards.find((one) => one.person.key === plan.actingFor) : null
    if (!card || (plan.actingFor && !other)) continue
    const terms = await readEmploymentTerms(actor, card.id, clock.now), from = addDateKeyDays(clock.today, plan.from), issued = addDateKeyDays(clock.today, Math.min(plan.from - 2, 0))
    const { id } = await createEmploymentChange(actor, card.id, { kind: plan.kind, how: "paper", effectiveFrom: from, initiative: "agreed", reason: plan.reason, number: terms.nextNumber, issuedOn: issued,
      ...(plan.kind === "acting" ? { allowance: plan.sum, actingFor: `agent:${other!.id}`, effectiveTo: addDateKeyDays(clock.today, plan.to ?? 14) } : { pay: plan.sum }) }, deps)
    if (plan.signed) await signChangeOnPaper(actor, card.id, id, { signedOn: issued }, deps)
  }
  return made
}

/** Once: one person's order of leaving, with half of the handover list ticked. Whoever left or was taken out by the company meanwhile is not touched. */
async function ensureExit(actor: AttendanceReviewer, clock: Clock, cards: readonly Card[]): Promise<number> {
  const plan = PERSONNEL_DEMO_EXIT, card = cards.find((one) => one.person.key === plan.person)
  if (!card) return 0
  const page = await readExitPage(actor, card.id, clock.now)
  if (page.exit || !page.hiredOn) return 0
  const deps = { baseUrl: "", actor: { userId: actor.userId, ip: null, ua: null }, now: clock.now }, noticeOn = addDateKeyDays(clock.today, plan.noticeOn), issuedOn = addDateKeyDays(clock.today, -1)
  const { id } = await createEmploymentExit(actor, card.id, { how: "paper", reason: plan.reason, lastDay: addDateKeyDays(clock.today, plan.lastDay), noticeOn, number: page.nextNumber, issuedOn, items: page.items }, deps)
  await signExitOnPaper(actor, card.id, id, { signedOn: issuedOn }, deps)
  const { exit } = await readExitPage(actor, card.id, clock.now)
  for (const item of exit?.items.slice(0, plan.handedOver) ?? []) await changeHandover(actor, card.id, id, { itemId: item.id, done: true }, clock.now)
  return 1
}

/** Once: what the company gave to whom, three certificates — one of them asked for and waiting — and two days that are near. Nobody is told of any of it. */
async function ensurePapers(actor: AttendanceReviewer, clock: Clock, cards: readonly Card[]): Promise<number> {
  const { organizationId } = actor, ago = (days: number) => addDateKeyDays(clock.today, -days), cardOf = (key: string) => cards.find((one) => one.person.key === key)
  let made = 0
  for (const plan of PERSONNEL_DEMO_PROPERTY) {
    const card = cardOf(plan.person)
    if (!card) continue
    const issuedOn = ago(plan.days) < demoFirstDay(card.person) ? demoFirstDay(card.person) : ago(plan.days)
    await issueProperty(actor, card.id, { items: [{ name: plan.name, number: plan.number ?? "", note: plan.note ?? "", issuedOn }] }, clock.now)
    made += 1
    if (plan.returned === undefined) continue
    const row = await prisma.mtmEmployeeProperty.findFirst({ where: { organizationId, agentId: card.id, name: plan.name, returnedOn: null }, select: { id: true } })
    if (row) await changeProperty(actor, card.id, row.id, { action: "return", returnedOn: ago(plan.returned) < issuedOn ? issuedOn : ago(plan.returned) }, clock.now)
  }
  for (const plan of PERSONNEL_DEMO_CERTIFICATES) {
    const card = cardOf(plan.person)
    if (!card) continue
    // Written as the person's own request; HR of a real company would be told, here nobody is.
    const { id } = await prisma.mtmCertificate.create({ data: { organizationId, agentId: card.id, kind: plan.kind, addressee: plan.addressee, note: plan.note ?? null, asked: true, createdAt: new Date(clock.now.getTime() - (plan.days * 24 + 2) * 3_600_000) }, select: { id: true } })
    if (plan.given) await issueCertificate(actor, id, { addressee: plan.addressee, number: (await readCertificatesPage(actor, {}, clock.now)).nextNumber, issuedOn: ago(plan.days), delivery: "paper" }, clock.now, { notify: async () => ({ sent: 0, failed: 0 }) as never })
    made += 1
  }
  const change = async (key: string, write: (file: EmployeeDossier) => void) => {
    const card = cardOf(key)
    if (!card) return
    const view = await readEmployeeDossierView(actor, card.id, clock.now), file = JSON.parse(JSON.stringify(view.dossier)) as EmployeeDossier
    write(file)
    await saveEmployeeDossier(actor, card.id, dossierBody(file, {}, view.version))
    made += 1
  }
  await change(PERSONNEL_DEMO_DEADLINES.contract.person, (file) => { file.contract.term = "fixed"; file.contract.endsOn = addDateKeyDays(clock.today, PERSONNEL_DEMO_DEADLINES.contract.inDays) })
  await change(PERSONNEL_DEMO_DEADLINES.document.person, (file) => { file.person.docExpiresOn = addDateKeyDays(clock.today, PERSONNEL_DEMO_DEADLINES.document.inDays) })
  return made
}

/** Once: two vacancies and the people who came to them, each at a step of their own. No resume, and nobody is reminded: what would be told is marked told. */
async function ensureHiring(actor: AttendanceReviewer, clock: Clock, cards: readonly Card[], made: (vacancyId: string) => Promise<void>): Promise<number> {
  const { organizationId } = actor, moment = (days: number, at: string) => localDateTimeToUtc(`${addDateKeyDays(clock.today, -days)}T${at}`, clock.timezone)
  let count = 0
  const silence = (vacancyId: string) => prisma.mtmCandidate.updateMany({ where: { organizationId, vacancyId }, data: { meetToldAt: clock.now, nextToldAt: clock.now } })
  for (const plan of PERSONNEL_DEMO_VACANCIES) {
    const position = await prisma.mtmPosition.findFirst({ where: { organizationId, archivedAt: null, name: { equals: plan.position, mode: "insensitive" } }, select: { id: true } })
    const { id: vacancyId } = await saveVacancy(actor, null, { title: plan.position, positionId: position?.id ?? null, headcount: 1, pay: plan.pay, wants: plan.wants, about: plan.about, place: "Bakı", leadUserId: null })
    await made(vacancyId)
    await prisma.mtmVacancy.update({ where: { id: vacancyId }, data: { createdAt: moment(plan.days, "10:00") } })
    for (const one of plan.candidates) {
      const by = one.by ? cards.find((card) => card.person.key === one.by)?.id : undefined
      const { id } = await addCandidate(actor, vacancyId, { name: one.name, phone: one.phone, source: one.source, referredBy: by ?? null, note: one.note ?? "" }, null, moment(one.days, "09:40"))
      for (const { days, at, step } of one.steps) await stepCandidate(actor, id, step.action === "meet" ? { action: "meet", at: step.past ? `${addDateKeyDays(clock.today, 1 - days)}T15:00` : meetingSlots(clock.today)[0] } : step, moment(days, at))
      if (one.stars) await changeCandidate(actor, id, { stars: one.stars }, clock.now)
      await silence(vacancyId)
      count += 1
    }
  }
  return count
}
/** A meeting nobody came to look at is set again for the next working day: the board of the demonstration company keeps living. What a person has moved or set is told to them as usual and is not touched. */
async function keepMeetingsAhead(clock: Clock, vacancyIds: readonly string[]) {
  await prisma.mtmCandidate.updateMany({ where: { organizationId: clock.organizationId, vacancyId: { in: [...vacancyIds] }, vacancy: { closedAt: null }, stage: "meet", rejectedAt: null, meetToldAt: { not: null }, meetAt: { lt: new Date(clock.now.getTime() - 86_400_000) } }, data: { meetAt: localDateTimeToUtc(meetingSlots(clock.today)[0], clock.timezone), meetToldAt: clock.now } })
}

/** «Şəxsi işlər»: one person has moved and waits for HR to look, another is asked for the account the salary goes to. Nobody is told. */
async function ensureFileRequests(actor: AttendanceReviewer, clock: Clock, cards: readonly Card[]) {
  const { organizationId } = actor, idOf = (key: string) => cards.find((card) => card.person.key === key)?.id, moved = idOf(PERSONNEL_DEMO_MOVED.key), asked = idOf(PERSONNEL_DEMO_ASKED)
  if (moved && !(await prisma.mtmFileRequest.count({ where: { organizationId, agentId: moved } }))) {
    const self = { organizationId, agentId: moved, role: "EMPLOYEE" }
    await startOwnFileChange(self, { topic: "address" }, clock.now)
    await saveOwnFileAnswer(self, { question: "address", value: { registered: PERSONNEL_DEMO_MOVED.address, same: true } }, clock.now)
    await sendOwnFileAnswers(self, clock.now, { quiet: true })
  }
  if (asked && !(await prisma.mtmFileRequest.count({ where: { organizationId, agentId: asked } })))
    await prisma.mtmFileRequest.create({ data: { organizationId, agentId: asked, origin: "hr", createdBy: actor.userId, asked: ["account"], questions: ["account"], remindedAt: clock.now } })
}

export async function fillPersonnelDemo(organizationId: string, now: Date = new Date()): Promise<PersonnelDemoResult> {
  const result: PersonnelDemoResult = { state: "ready", created: 0, days: 0, marks: 0, absences: 0, waiting: 0, orders: 0, positions: 0, exits: 0, papers: 0, candidates: 0 }
  if (!(await readAttendanceFeature(prisma, organizationId))) return { ...result, state: "off" }
  // What HR would have written is written in an administrator's name: the tables ask for a user of the company.
  const admin = await prisma.user.findFirst({ where: { organizationId, isActive: true, anonymizedAt: null, platformSupport: false, role: { in: ["admin", "superadmin"] } }, select: { id: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })
  if (!admin) return { ...result, state: "no_admin" }
  const actor: AttendanceReviewer = { organizationId, userId: admin.id, principalType: "session" }
  const timezone = await leaveTimezone(prisma, organizationId), clock: Clock = { organizationId, timezone, now, today: currentDateKey(now, timezone) }

  const state = await readState(organizationId)
  for (const person of PERSONNEL_DEMO_PEOPLE) {
    if (state.people.includes(person.key) || person.hired > clock.today) continue
    if (await ensurePerson(actor, person, timezone)) result.created += 1
    state.people.push(person.key)
    await writeState(organizationId, state)
  }
  const made: Array<{ id: string; externalCode: string | null }> = await prisma.mtmAgent.findMany({ where: { organizationId, externalCode: { startsWith: PERSONNEL_DEMO_PREFIX }, status: "ACTIVE", attendanceExcluded: false, attendanceParticipant: true }, select: { id: true, externalCode: true }, orderBy: { externalCode: "asc" } })
  const cards: Card[] = made.flatMap((row) => { const person = isPersonnelDemoCode(row.externalCode) ? PERSONNEL_DEMO_PEOPLE.find((one) => personnelDemoCode(one) === row.externalCode) : undefined; return person ? [{ id: row.id, person }] : [] })
  const rules = await readAttendanceRules(organizationId), holidays = await readLeaveHolidays(prisma, organizationId)
  // Leave first: a day somebody is away is a day without marks.
  result.absences = await ensureAbsences(actor, clock, cards) + await ensureSomebodyAway(actor, clock, cards, rules, holidays)
  Object.assign(result, await ensureDays(clock, cards, rules, holidays))
  if (!state.extras) {
    // Marked before it is written: a second announcement of the same thing is worse than a missing one.
    state.extras = true
    await writeState(organizationId, state)
    result.orders = await ensureExtras(actor, clock, cards, rules)
  }
  if (!state.positions && cards.length) {
    state.positions = true
    await writeState(organizationId, state)
    result.positions = await ensurePositions(actor, clock, cards)
  }
  if (!state.exits && cards.length) {
    state.exits = true
    await writeState(organizationId, state)
    result.exits = await ensureExit(actor, clock, cards)
  }
  if (!state.papers && cards.length) {
    state.papers = true
    await writeState(organizationId, state)
    result.papers = await ensurePapers(actor, clock, cards)
  }
  if (!state.files && cards.length) {
    state.files = true
    await writeState(organizationId, state)
    await ensureFileRequests(actor, clock, cards)
  }
  if (!state.hiring && cards.length && (await readHiringSwitch(prisma, organizationId))) {
    state.hiring = []
    await writeState(organizationId, state)
    result.candidates = await ensureHiring(actor, clock, cards, async (id) => { state.hiring!.push(id); await writeState(organizationId, state) })
  } else if (state.hiring?.length) await keepMeetingsAhead(clock, state.hiring)
  result.waiting = await ensureWaiting(actor, clock, cards)
  return result
}

/** Every ten minutes, with the field day's pulse (/api/cron/mtm-demo-pulse). */
export function runPersonnelDemoJob(now?: Date) {
  return runWithRlsBypass(() => withJobLease({ name: "personnel-demo", ttlMs: 10 * 60_000 }, async () => {
    const organizations = await prisma.organization.findMany({ where: { isActive: true, slug: { in: [...PERSONNEL_DEMO_SLUGS] }, features: { array_contains: [MTM_DEMO_PULSE_FEATURE] } }, select: { id: true } })
    const results: PersonnelDemoResult[] = []
    for (const organization of organizations) results.push(await runWithTenant(organization.id, () => fillPersonnelDemo(organization.id, now ?? new Date())))
    return results
  }))
}
