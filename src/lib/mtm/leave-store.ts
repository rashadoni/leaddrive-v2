import { createHash, randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { addDateKeyDays, currentDateKey } from "@/lib/mtm/mobile-week"
import { isValidTimezone } from "@/lib/timezone"
import { isCrmAdminRole, isPersonnelManager } from "@/lib/mtm/attendance-manager"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import { currentAttendanceReadActor } from "@/lib/mtm/attendance-read-access"
import { attendanceRuleForDate } from "@/lib/mtm/attendance-rules"
import { readAttendanceRules } from "@/lib/mtm/attendance-rule-store"
import { requireAttendanceSelf, type AttendanceSelf } from "@/lib/mtm/attendance-self-access"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { AttendanceRequestDetailsSchema, AttendanceRequestError, attendanceRequestMinutes } from "@/lib/mtm/attendance-request-contract"
import { listAttendanceRequestsForReview } from "@/lib/mtm/attendance-request-review"
import { attendanceEmployeeManager, readAttendanceHireDates, recordAttendanceInitialHire } from "@/lib/mtm/attendance-employee-store"
import type { AttendanceDayKind } from "@/lib/mtm/attendance-day-kinds"
import { DEFAULT_LEAVE_NORM_DAYS, hourlyLeaveShare, leaveBalance, leaveChargedDates, leaveWorkYear, type LeaveEntitlement, type LeaveFacts, type LeaveNorm, type LeaveOpening } from "@/lib/mtm/leave-year"
import { LeaveEntitlementInputSchema, LeaveNormInputSchema, LeaveOverviewQuerySchema,
  type LeaveEmployee, type LeaveOverview, type LeavePerson, type LeaveQueueItem, type LeaveSpan, type LeaveSpanTone, type OwnLeave } from "@/lib/mtm/leave-contract"

type Tx = Prisma.TransactionClient
export const ANNUAL_LEAVE_KEY = "ANNUAL_LEAVE"
export const LEAVE_NORM_KEY = "annualLeaveNorm"
const PEOPLE_MAX = 5000
const key = (value: Date) => value.toISOString().slice(0, 10)
const day = (value: string) => new Date(`${value}T00:00:00.000Z`)
export const leaveFail = (code: string, status = 409): never => { throw new AttendanceRequestError(`MTM_LEAVE_${code}`, status) }

// ── What the numbers stand on ────────────────────────────────────────────────
const NormSchema = z.object({ schemaVersion: z.literal(1), history: z.array(z.object({ since: z.string().nullable(), days: z.number().min(0).max(366) }).strict()).min(1).max(100) }).strict()
export async function readLeaveNorms(tx: Pick<Tx, "mtmSetting">, organizationId: string): Promise<{ history: LeaveNorm[]; version: string | null }> {
  const row = await tx.mtmSetting.findUnique({ where: { organizationId_key: { organizationId, key: LEAVE_NORM_KEY } }, select: { value: true, updatedAt: true } })
  if (!row) return { history: [{ since: null, days: DEFAULT_LEAVE_NORM_DAYS }], version: null }
  const parsed = NormSchema.safeParse(row.value)
  if (!parsed.success) return leaveFail("NORM_INVALID_STORED")
  return { history: parsed.data.history, version: row.updatedAt.toISOString() }
}
export async function leaveTimezone(tx: Pick<Tx, "mtmSetting">, organizationId: string): Promise<string> {
  const setting = await tx.mtmSetting.findUnique({ where: { organizationId_key: { organizationId, key: "timezone" } }, select: { value: true } })
  const timezone = setting?.value ?? "Asia/Baku"
  return typeof timezone === "string" && isValidTimezone(timezone) ? timezone : leaveFail("TIMEZONE_INVALID")
}
/** The company's holidays: they are not charged to a leave. */
export async function readLeaveHolidays(tx: Pick<Tx, "mtmWorkCalendarDay">, organizationId: string): Promise<Set<string>> {
  const rows = await tx.mtmWorkCalendarDay.findMany({ where: { organizationId, teamId: null, agentId: null, deletedAt: null, kind: { in: ["PUBLIC_HOLIDAY", "COMPANY_HOLIDAY"] } }, select: { date: true } })
  return new Set(rows.map(row => key(row.date)))
}
type EntitlementRow = { agentId: string; version: number; baseDays: Prisma.Decimal | null; extraDays: Prisma.Decimal; openingWorkYearStart: Date | null
  openingUsedDays: Prisma.Decimal | null; openingCarryDays: Prisma.Decimal | null; createdAt: Date }
type Entitlements = { version: number; list: LeaveEntitlement[]; opening: LeaveOpening | null }
async function readEntitlements(tx: Tx, organizationId: string, agentIds: string[], timezone: string): Promise<Map<string, Entitlements>> {
  const result = new Map<string, Entitlements>()
  if (!agentIds.length) return result
  const rows = await tx.$queryRaw<EntitlementRow[]>`SELECT "agentId", version, "baseDays", "extraDays", "openingWorkYearStart", "openingUsedDays", "openingCarryDays", "createdAt"
    FROM mtm_leave_entitlements WHERE "organizationId" = ${organizationId} AND "agentId" = ANY(${agentIds}::text[]) ORDER BY "agentId", version`
  for (const row of rows) {
    const entry = result.get(row.agentId) ?? { version: 0, list: [], opening: null }
    entry.version = row.version
    entry.list.push({ since: currentDateKey(row.createdAt, timezone), baseDays: row.baseDays === null ? null : Number(row.baseDays), extraDays: Number(row.extraDays) })
    if (row.openingWorkYearStart) entry.opening = { workYearStart: key(row.openingWorkYearStart), usedDays: Number(row.openingUsedDays), carryDays: Number(row.openingCarryDays) }
    result.set(row.agentId, entry)
  }
  return result
}
/** Approved annual leave of everyone asked about, day by day; overlapping approvals take a day once. */
async function readTaken(tx: Tx, organizationId: string, agentIds: string[], holidays: ReadonlySet<string>): Promise<Map<string, Map<string, number>>> {
  const result = new Map<string, Map<string, number>>()
  if (!agentIds.length) return result
  const rows = await tx.mtmHrmRequest.findMany({ where: { organizationId, agentId: { in: agentIds }, status: "APPROVED", attendanceDetails: { path: ["dayKind", "key"], equals: ANNUAL_LEAVE_KEY } },
    select: { agentId: true, startDate: true, endDate: true, attendanceDetails: true } })
  for (const row of rows) {
    const details = AttendanceRequestDetailsSchema.safeParse(row.attendanceDetails)
    if (!details.success) continue
    const { unit, startTime, endTime } = details.data
    const share = unit === "DAYS" ? 1 : hourlyLeaveShare(attendanceRequestMinutes({ unit, startTime: startTime ?? undefined, endTime: endTime ?? undefined }))
    const own = result.get(row.agentId) ?? new Map<string, number>()
    for (const date of leaveChargedDates(key(row.startDate), key(row.endDate), holidays)) own.set(date, Math.min(1, unit === "DAYS" ? 1 : (own.get(date) ?? 0) + share))
    result.set(row.agentId, own)
  }
  return result
}
type Card = { id: string; createdAt: Date }
export type LeaveFactsBook = { facts: Map<string, LeaveFacts>; versions: Map<string, Entitlements>; norms: LeaveNorm[]; normVersion: string | null; holidays: Set<string> }
/** Everything a balance is made of, read in the caller's own snapshot. */
export async function readLeaveFacts(tx: Tx, organizationId: string, cards: readonly Card[], timezone: string): Promise<LeaveFactsBook> {
  const ids = cards.map(card => card.id)
  const holidays = await readLeaveHolidays(tx, organizationId)
  const { history: norms, version: normVersion } = await readLeaveNorms(tx, organizationId)
  const hired = await readAttendanceHireDates(tx, organizationId, ids, timezone)
  const versions = await readEntitlements(tx, organizationId, ids, timezone)
  const taken = await readTaken(tx, organizationId, ids, holidays)
  const facts = new Map(cards.map(card => [card.id, { hireDate: hired.get(card.id) ?? null, cardSince: currentDateKey(card.createdAt, timezone),
    entitlements: versions.get(card.id)?.list ?? [], opening: versions.get(card.id)?.opening ?? null, norms, taken: taken.get(card.id) ?? new Map<string, number>() } satisfies LeaveFacts]))
  return { facts, versions, norms, normVersion, holidays }
}

// ── The page ─────────────────────────────────────────────────────────────────
/** Which colour a kind takes in the calendar; null for what is not an absence (remote work, overtime, violations). */
export function leaveSpanTone(kind: Pick<AttendanceDayKind, "key" | "group">): LeaveSpanTone | null {
  if (kind.key === ANNUAL_LEAVE_KEY || kind.key === "ADDITIONAL_LEAVE") return "leave"
  if (kind.key === "SICK_LEAVE" || kind.key === "UNPAID_SICK") return "sick"
  if (kind.key === "BUSINESS_TRIP") return "trip"
  return kind.group === "PAID_LEAVE" || kind.group === "UNPAID_LEAVE" ? "other" : null
}
const spanSelect = { id: true, agentId: true, status: true, startDate: true, endDate: true, attendanceDetails: true } satisfies Prisma.MtmHrmRequestSelect
function toSpan(row: Prisma.MtmHrmRequestGetPayload<{ select: typeof spanSelect }>, holidays: ReadonlySet<string>): LeaveSpan | null {
  const details = AttendanceRequestDetailsSchema.safeParse(row.attendanceDetails)
  if (!details.success || details.data.unit !== "DAYS" || details.data.kind === "TIME_CORRECTION") return null
  const tone = leaveSpanTone(details.data.dayKind)
  if (!tone) return null
  const from = key(row.startDate), to = key(row.endDate)
  return { id: row.id, agentId: row.agentId, annual: details.data.dayKind.key === ANNUAL_LEAVE_KEY, tone, names: details.data.dayKind.names, from, to,
    status: row.status === "PENDING" ? "PENDING" : "APPROVED", days: leaveChargedDates(from, to, tone === "trip" ? new Set() : holidays).length }
}
const cardSelect = { id: true, name: true, position: true, createdAt: true, userId: true, departmentId: true, department: { select: { name: true } }, team: { select: { id: true, name: true } } } satisfies Prisma.MtmAgentSelect
type CardRow = Prisma.MtmAgentGetPayload<{ select: typeof cardSelect }>
/** The department; a company that keeps only sections is grouped by them. */
const unitOf = (card: CardRow) => card.department ? { id: card.departmentId, name: card.department.name } : card.team ? { id: `team:${card.team.id}`, name: card.team.name } : { id: null, name: null }
type Viewer = { role: string; hiddenModules: string[]; mtmAttendanceAll: boolean; id: string }
const mayEdit = (viewer: Viewer, card: CardRow) => isPersonnelManager(viewer) && (isCrmAdminRole(viewer.role) || card.userId !== viewer.id)
function toPerson(card: CardRow, book: LeaveFactsBook, viewer: Viewer, today: string): LeavePerson {
  const facts = book.facts.get(card.id)!, unit = unitOf(card), entitlement = book.versions.get(card.id)
  return { id: card.id, name: card.name, position: card.position, departmentId: unit.id, departmentName: unit.name,
    entitlementVersion: entitlement?.version ?? 0, ownBaseDays: entitlement?.list.at(-1)?.baseDays ?? null, ownExtraDays: entitlement?.list.at(-1)?.extraDays ?? 0, editable: mayEdit(viewer, card), balance: leaveBalance(facts, today) }
}
async function viewerOf(tx: Tx, reviewer: AttendanceReviewer): Promise<Viewer> {
  const user = await tx.user.findFirst({ where: { id: reviewer.userId, organizationId: reviewer.organizationId }, select: { id: true, role: true, hiddenModules: true, mtmAttendanceAll: true } })
  return user ?? leaveFail("FORBIDDEN", 403)
}

/** Personnel → Leave: the requests waiting, the team's calendar and everyone's balance, from one snapshot. */
export async function readLeaveOverview(reviewer: AttendanceReviewer, raw: unknown, now = new Date()): Promise<LeaveOverview> {
  const parsed = LeaveOverviewQuerySchema.safeParse(raw)
  if (!parsed.success) return leaveFail("INVALID", 400)
  const { from, to } = parsed.data, { organizationId } = reviewer
  // The queue keeps the review rules of its own (a viewer who may not decide gets an empty one).
  const review = await listAttendanceRequestsForReview(reviewer, { status: "PENDING" })
    .catch(error => { if (error instanceof AttendanceRequestError && error.status === 403) return null; throw error })
  return prisma.$transaction(async (tx: Tx) => {
    const actor = await currentAttendanceReadActor(tx, reviewer), viewer = await viewerOf(tx, reviewer)
    const timezone = await leaveTimezone(tx, organizationId), today = currentDateKey(now, timezone)
    const cards = await tx.mtmAgent.findMany({ where: { organizationId, status: "ACTIVE", attendanceExcluded: false, ...ATTENDANCE_TRACKED_CARD_WHERE,
      ...(actor.scopedAgentIds === null ? {} : { id: { in: [...actor.scopedAgentIds] } }) }, select: cardSelect, orderBy: [{ name: "asc" }, { id: "asc" }], take: PEOPLE_MAX + 1 })
    if (cards.length > PEOPLE_MAX) return leaveFail("TOO_LARGE", 422)
    const book = await readLeaveFacts(tx, organizationId, cards, timezone), byId = new Map(cards.map(card => [card.id, card]))
    const queueRows = (review?.items ?? []).filter(item => byId.has(item.agentId) && item.details.unit === "DAYS" && item.details.kind !== "TIME_CORRECTION" && leaveSpanTone(item.details.dayKind))
    const dates = [from, to, ...queueRows.flatMap(item => [item.startDate, item.endDate])].sort()
    const rows = cards.length ? await tx.mtmHrmRequest.findMany({ where: { organizationId, agentId: { in: cards.map(card => card.id) }, status: { in: ["PENDING", "APPROVED"] },
      attendanceDetails: { not: Prisma.DbNull }, startDate: { lte: day(dates.at(-1)!) }, endDate: { gte: day(dates[0]) } }, select: spanSelect, orderBy: [{ startDate: "asc" }, { id: "asc" }] }) : []
    const spans = rows.map(row => toSpan(row, book.holidays)).filter((span): span is LeaveSpan => span !== null)
    const sizes = new Map<string | null, number>()
    for (const card of cards) sizes.set(unitOf(card).id, (sizes.get(unitOf(card).id) ?? 0) + 1)
    const queue = queueRows.map((item): LeaveQueueItem => {
      const card = byId.get(item.agentId)!, unit = unitOf(card), annual = item.details.dayKind.key === ANNUAL_LEAVE_KEY, tone = leaveSpanTone(item.details.dayKind)!
      const charged = leaveChargedDates(item.startDate, item.endDate, tone === "trip" ? new Set() : book.holidays).length
      const balance = leaveBalance(book.facts.get(card.id)!, item.startDate, today)
      return { ...item, position: card.position, departmentName: unit.name, departmentSize: sizes.get(unit.id) ?? 1, annual, tone, days: charged, balanceState: balance.state,
        balance: annual && balance.remainingDays !== null ? { before: balance.remainingDays, after: Math.round((balance.remainingDays - charged) * 100) / 100 } : null,
        tooEarlyUntil: annual && balance.eligibleFrom && item.startDate < balance.eligibleFrom ? balance.eligibleFrom : null,
        absent: spans.filter(span => span.agentId !== card.id && span.from <= item.endDate && span.to >= item.startDate && unitOf(byId.get(span.agentId)!).id === unit.id)
          .map(span => ({ name: byId.get(span.agentId)!.name, from: span.from, to: span.to, pending: span.status === "PENDING" })),
        holidays: [...book.holidays].filter(date => date >= item.startDate && date <= item.endDate).sort() }
    })
    const rule = attendanceRuleForDate(await readAttendanceRules(organizationId, tx), today)
    const holidays = [...book.holidays].filter(date => date >= from && date <= to).sort()
    const years = Array.from({ length: Number(to.slice(0, 4)) - Number(from.slice(0, 4)) + 1 }, (_, index) => Number(from.slice(0, 4)) + index)
    return { today, from, to, canManage: isPersonnelManager(viewer), canDecide: review !== null, norm: { days: book.norms.at(-1)!.days, version: book.normVersion },
      people: cards.map(card => toPerson(card, book, viewer, today)), spans: spans.filter(span => span.from <= to && span.to >= from), queue, queueHasMore: Boolean(review?.nextCursor),
      holidays, weekendDays: [...rule.weekendDays], yearsWithoutHolidays: years.filter(year => ![...book.holidays].some(date => date.startsWith(`${year}-`))) }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 20_000 })
}

// ── One person ───────────────────────────────────────────────────────────────
export async function readLeaveEmployee(reviewer: AttendanceReviewer, agentId: string, now = new Date()): Promise<LeaveEmployee> {
  const { organizationId } = reviewer
  return prisma.$transaction(async (tx: Tx) => {
    const actor = await currentAttendanceReadActor(tx, reviewer), viewer = await viewerOf(tx, reviewer)
    const card = actor.scopedAgentIds === null || actor.scopedAgentIds.includes(agentId)
      ? await tx.mtmAgent.findFirst({ where: { organizationId, id: agentId, ...ATTENDANCE_TRACKED_CARD_WHERE }, select: cardSelect }) : null
    if (!card) return leaveFail("EMPLOYEE_NOT_FOUND", 404)
    const timezone = await leaveTimezone(tx, organizationId), today = currentDateKey(now, timezone)
    const book = await readLeaveFacts(tx, organizationId, [card], timezone)
    const rows = await tx.mtmHrmRequest.findMany({ where: { organizationId, agentId, attendanceDetails: { not: Prisma.DbNull } }, select: spanSelect, orderBy: [{ startDate: "desc" }, { id: "desc" }], take: 500 })
    const orders = await tx.$queryRaw<Array<{ id: string; leaveRequestId: string; number: string }>>`SELECT id, "leaveRequestId", number FROM mtm_leave_orders
      WHERE "organizationId" = ${organizationId} AND "agentId" = ${agentId} AND "voidedAt" IS NULL`
    const byRequest = new Map(orders.map(order => [order.leaveRequestId, order]))
    return { today, person: toPerson(card, book, viewer, today), norm: book.norms.at(-1)!.days,
      history: rows.flatMap(row => {
        const span = toSpan(row, book.holidays), order = byRequest.get(row.id)
        return span ? [{ ...span, closed: row.status === "REJECTED" || row.status === "CANCELLED" ? row.status : null, orderId: order?.id ?? null, orderNumber: order?.number ?? null }] : []
      }).slice(0, 50) }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 })
}

/** The employee's own balance, and what a leave they are choosing would leave of it. */
export async function readOwnLeave(self: AttendanceSelf, raw: unknown, now = new Date()): Promise<OwnLeave> {
  const query = z.object({ from: z.string().optional(), to: z.string().optional() }).strict().safeParse(raw)
  if (!query.success || Boolean(query.data.from) !== Boolean(query.data.to)) return leaveFail("INVALID", 400)
  const range = query.data.from ? LeaveOverviewQuerySchema.safeParse(query.data) : null
  if (range && !range.success) return leaveFail("INVALID", 400)
  return prisma.$transaction(async (tx: Tx) => {
    const timezone = await requireAttendanceSelf(tx, self), today = currentDateKey(now, timezone)
    const card = await tx.mtmAgent.findFirst({ where: { organizationId: self.organizationId, id: self.agentId }, select: { id: true, createdAt: true } })
    if (!card) return leaveFail("EMPLOYEE_NOT_FOUND", 404)
    const book = await readLeaveFacts(tx, self.organizationId, [card], timezone), facts = book.facts.get(card.id)!
    if (!range) return { today, balance: leaveBalance(facts, today), preview: null }
    const { from, to } = range.data, charged = leaveChargedDates(from, to, book.holidays).length, before = leaveBalance(facts, from, today).remainingDays
    return { today, balance: leaveBalance(facts, today), preview: { days: charged, holidays: [...book.holidays].filter(date => date >= from && date <= to).sort(), before,
      after: before === null ? null : Math.round((before - charged) * 100) / 100 } }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 })
}

// ── What HR writes ───────────────────────────────────────────────────────────
/**
 * The norm, the additional days and the opening of one person, as a new version. With no hire date
 * on the card yet it is recorded first — the same event the employee's page records, so there is
 * one hire date and not two. HR never set their own; an administrator does.
 */
export async function saveLeaveEntitlement(actor: AttendanceReviewer, raw: unknown, now = new Date()) {
  const parsed = LeaveEntitlementInputSchema.safeParse(raw)
  if (!parsed.success) return leaveFail("INVALID", 400)
  const input = parsed.data, { organizationId } = actor
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), { timezone } = access, today = currentDateKey(now, timezone)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-leave-entitlement:${organizationId}:${input.agentId}`}, 0))`
    const card = await tx.mtmAgent.findFirst({ where: { organizationId, id: input.agentId, ...ATTENDANCE_TRACKED_CARD_WHERE }, select: { id: true, userId: true, createdAt: true } })
    if (!card) return leaveFail("EMPLOYEE_NOT_FOUND", 404)
    if (!access.isAdmin && card.userId === actor.userId) return leaveFail("ADMIN_REQUIRED", 403)
    const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex")
    const [done] = await tx.$queryRaw<Array<{ version: number; createdBy: string; hash: string | null }>>`SELECT entitlement.version, entitlement."createdBy",
      (SELECT audit."newData"->>'hash' FROM mtm_audit_logs audit WHERE audit."organizationId" = entitlement."organizationId" AND audit."entityId" = entitlement.id AND audit."metadataKind" = 'mtm_leave' LIMIT 1) AS hash
      FROM mtm_leave_entitlements entitlement WHERE entitlement."organizationId" = ${organizationId} AND entitlement."requestId" = ${input.requestId}`
    if (done) return done.hash === hash && done.createdBy === actor.userId ? { version: done.version, idempotent: true } : leaveFail("REPLAY_MISMATCH")
    const [previous] = await tx.$queryRaw<Array<EntitlementRow & { id: string }>>`SELECT * FROM mtm_leave_entitlements WHERE "organizationId" = ${organizationId} AND "agentId" = ${input.agentId} ORDER BY version DESC LIMIT 1`
    if ((previous?.version ?? 0) !== input.expectedVersion) return leaveFail("CHANGED")
    let hireDate = (await readAttendanceHireDates(tx, organizationId, [input.agentId], timezone)).get(input.agentId) ?? null
    if (input.hireDate && input.hireDate !== hireDate) {
      if (hireDate) return leaveFail("HIRE_DATE_RECORDED")
      if (input.hireDate > today) return leaveFail("HIRE_DATE_FUTURE", 400)
      await recordAttendanceInitialHire(tx, actor, input.agentId, input.hireDate, timezone)
      hireDate = input.hireDate
    }
    const year = hireDate ? leaveWorkYear(hireDate, today) : null
    if (input.opening && !year) return leaveFail("HIRE_DATE_REQUIRED", 400)
    // An opening corrected later still speaks of the work year it was written for.
    const openingYear = input.opening ? previous?.openingWorkYearStart && hireDate && key(previous.openingWorkYearStart) >= hireDate ? key(previous.openingWorkYearStart) : year!.from
      : previous?.openingWorkYearStart ? key(previous.openingWorkYearStart) : null
    const used = input.opening ? input.opening.usedDays : previous?.openingUsedDays == null ? null : Number(previous.openingUsedDays)
    const carry = input.opening ? input.opening.carryDays : previous?.openingCarryDays == null ? null : Number(previous.openingCarryDays)
    const id = randomUUID(), version = (previous?.version ?? 0) + 1
    await tx.$executeRaw`INSERT INTO mtm_leave_entitlements (id, "organizationId", "agentId", version, "requestId", "baseDays", "extraDays", "openingWorkYearStart", "openingUsedDays", "openingCarryDays", reason, "createdBy", "createdAt")
      VALUES (${id}, ${organizationId}, ${input.agentId}, ${version}, ${input.requestId}, ${input.baseDays}::numeric, ${input.extraDays}::numeric, ${openingYear}::date, ${used}::numeric, ${carry}::numeric, ${input.reason}, ${actor.userId}, ${now})`
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId: input.agentId, action: "MTM_LEAVE_ENTITLEMENT_SAVED", entity: "mtm_leave_entitlement", entityId: id, metadataKind: "mtm_leave",
      oldData: previous ? { version: previous.version, baseDays: previous.baseDays === null ? null : Number(previous.baseDays), extraDays: Number(previous.extraDays),
        openingUsedDays: previous.openingUsedDays === null ? null : Number(previous.openingUsedDays), openingCarryDays: previous.openingCarryDays === null ? null : Number(previous.openingCarryDays) } : Prisma.JsonNull,
      newData: { version, baseDays: input.baseDays, extraDays: input.extraDays, openingWorkYearStart: openingYear, openingUsedDays: used, openingCarryDays: carry, hireDate: input.hireDate ?? null, reason: input.reason, hash } } })
    return { version, idempotent: false }
  }, { timeout: 15_000 })
}

/**
 * The company's norm. The first one covers every work year; a later one applies to the work years
 * running when it is set and to those after them, so what was already settled does not move.
 */
export async function saveLeaveNorm(actor: AttendanceReviewer, raw: unknown, now = new Date()) {
  const parsed = LeaveNormInputSchema.safeParse(raw)
  if (!parsed.success) return leaveFail("INVALID", 400)
  const { organizationId } = actor
  return prisma.$transaction(async (tx: Tx) => {
    const { timezone } = await attendanceEmployeeManager(tx, actor), today = currentDateKey(now, timezone)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-leave-norm:${organizationId}`}, 0))`
    const current = await readLeaveNorms(tx, organizationId)
    if (current.version !== parsed.data.version) return leaveFail("CHANGED")
    const before = current.history.at(-1)!.days
    if (current.version && before === parsed.data.days) return { days: before, version: current.version }
    const history = current.version ? [...current.history.filter(entry => entry.since !== today), { since: today, days: parsed.data.days }] : [{ since: null, days: parsed.data.days }]
    const updatedAt = new Date(Math.max(now.getTime(), current.version ? Date.parse(current.version) + 1 : 0)), value = { schemaVersion: 1, history }
    await tx.mtmSetting.upsert({ where: { organizationId_key: { organizationId, key: LEAVE_NORM_KEY } }, create: { organizationId, key: LEAVE_NORM_KEY, value, updatedAt }, update: { value, updatedAt } })
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, action: "MTM_LEAVE_NORM_SAVED", entity: "mtm_setting", entityId: LEAVE_NORM_KEY, metadataKind: "mtm_leave",
      oldData: { days: before }, newData: { days: parsed.data.days, since: history.at(-1)!.since } } })
    return { days: parsed.data.days, version: updatedAt.toISOString() }
  }, { timeout: 15_000 })
}

/** The day back at work: the first day after the leave that is neither a holiday nor a rest day. */
export function leaveReturnDate(to: string, holidays: ReadonlySet<string>, weekendDays: readonly number[]): string {
  let date = addDateKeyDays(to, 1)
  for (let guard = 0; guard < 60 && (holidays.has(date) || weekendDays.includes(new Date(`${date}T00:00:00Z`).getUTCDay())); guard += 1) date = addDateKeyDays(date, 1)
  return date
}
