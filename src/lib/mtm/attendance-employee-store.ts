import { identityCrmSeatUserWhere } from "@/lib/identity/crm-seat-policy"
import { hrMayChangeLogin, isCrmAdminRole, isOfficeLogin, isPersonnelManager } from "@/lib/mtm/attendance-manager"
import { identityDirectoryPhone } from "@/lib/identity/directory-contact"
import { createHash, randomUUID } from "node:crypto"
import { ATTENDANCE_TRACKED_CARD_WHERE, attendanceTrackedCardSql, isAttendanceTrackedCard } from "@/lib/mtm/attendance-tracking"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { withLegacyCredentialMaintenance } from "@/lib/identity/legacy-credential-write"
import { readLegacyPhoneAssignmentBoundaryInTransaction } from "@/lib/identity/legacy-credential-boundary"
import { phoneTakenInModule } from "@/lib/mtm/mobile-login-phone"
import { readAttendanceProjectionInTransaction } from "@/lib/mtm/attendance-report-store"
import { summarizeMtmAttendanceRows } from "@/lib/mtm/attendance-report"
import { isValidTimezone, localDateTimeToUnambiguousUtc } from "@/lib/timezone"
import { addDateKeyDays, currentDateKey, isDateKey } from "@/lib/mtm/mobile-week"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { ATTENDANCE_MANAGER_ROLES, AttendanceEmployeeCardSchema, AttendanceEmployeeEnrollmentSchema, AttendanceEmploymentInputSchema, AttendanceParticipationInputSchema, type AttendanceEmployeeDirectory, type AttendanceEmployeeDetail, type AttendanceEmployeeToday, type AttendanceUnitInput, AttendanceEmployeeProfileSchema, AttendanceEmployeeRemoveSchema, OFFICE_EMPLOYEE_CRM_ROLE } from "@/lib/mtm/attendance-employee-contract"
import { readAttendanceParticipationHistory } from "@/lib/mtm/attendance-participation-store"
import { lockAttendanceRequests } from "@/lib/mtm/attendance-self-access"
import { lockMtmWorkdayTransitions } from "@/lib/mtm/workday"
import { recordWorkforceEmploymentEventInTransaction, WorkforceEmploymentHistoryError } from "@/lib/workforce/employment-history"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { resolveAttendanceReviewerScope } from "@/lib/mtm/attendance-request-decision"
import { resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { ATTENDANCE_FEATURE_SETTING_KEY } from "@/lib/mtm/attendance-feature"
import { managerAssignmentCreatesCycle } from "@/lib/mtm/agent-administration"
import { agentHistory } from "@/lib/mtm/agent-deletion"
import { readAttendanceEmployeePreparation } from "@/lib/mtm/attendance-employee-preparation"
import { issueAttendancePersonnelNumbers } from "@/lib/mtm/attendance-personnel-number"

type EmploymentRow = { id: string; agentId: string; kind: "HIRE" | "TERMINATION" | "REHIRE"; effectiveAt: Date; recordedByUserId: string; recordedDate: string | null }
function employmentDate(event: EmploymentRow, timezone: string) {
  if (event.recordedDate && isDateKey(event.recordedDate)) return event.recordedDate
  return event.kind === "TERMINATION" ? addDateKeyDays(currentDateKey(event.effectiveAt, timezone), -1) : currentDateKey(event.effectiveAt, timezone)
}
/** People, CRM users, sections and departments one Personnel list reads at most. */
export const ATTENDANCE_DIRECTORY_MAX = 5000

export async function requireAttendanceEmployeeAdmin(tx: Prisma.TransactionClient, actor: AttendanceReviewer) {
  return (await attendanceEmployeeManager(tx, actor)).timezone
}
/** The same check, also saying whether this is an administrator or HR (attendance-manager.ts). */
export async function attendanceEmployeeManager(tx: Prisma.TransactionClient, actor: AttendanceReviewer) {
  await tx.$executeRaw`SELECT set_config('lock_timeout', '3s', true)`
  await tx.$queryRaw`SELECT "id" FROM mtm_settings WHERE "organizationId" = ${actor.organizationId} AND "key" IN (${ATTENDANCE_FEATURE_SETTING_KEY}, 'timezone') ORDER BY "key" FOR SHARE`
  await resolveAttendanceReviewerScope(tx, actor)
  // Managing people is for an administrator or HR, not a team manager's card.
  const [user] = await tx.$queryRaw<Array<{ role: string; hiddenModules: string[]; mtmAttendanceAll: boolean }>>`SELECT "role", "hiddenModules", "mtmAttendanceAll" FROM "users" WHERE "organizationId" = ${actor.organizationId} AND "id" = ${actor.userId} AND "isActive" AND "anonymizedAt" IS NULL FOR SHARE`
  if (!user || !isPersonnelManager(user)) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_ADMIN_REQUIRED", 403)
  const setting = await tx.mtmSetting.findUnique({ where: { organizationId_key: { organizationId: actor.organizationId, key: "timezone" } }, select: { value: true } })
  const timezone = setting?.value ?? "Asia/Baku"
  if (typeof timezone !== "string" || !isValidTimezone(timezone)) throw new AttendanceRequestError("MTM_ATTENDANCE_TIMEZONE_INVALID")
  return { timezone, isAdmin: isCrmAdminRole(user.role), role: user.role }
}
/**
 * What a manager's or supervisor's card sees in Route & Field follows from its
 * team, the team's region and everyone reporting under it, at any depth. HR who
 * also hold such a card may not grow that by editing people here, so the scope
 * is measured before and after the write, inside the transaction. An
 * administrator already sees everyone.
 */
export async function ownFieldScope(tx: Prisma.TransactionClient, actor: AttendanceReviewer, access: { isAdmin: boolean; role: string }): Promise<ReadonlySet<string> | null> {
  if (access.isAdmin) return null
  const field = await resolveMtmRouteActor(tx, { organizationId: actor.organizationId, userId: actor.userId, webRole: access.role })
  return field && (field.role === "MANAGER" || field.role === "SUPERVISOR") ? new Set(field.scopedAgentIds ?? []) : null
}
export async function refuseWiderFieldScope(tx: Prisma.TransactionClient, actor: AttendanceReviewer, access: { isAdmin: boolean; role: string }, before: ReadonlySet<string> | null) {
  if (!before) return
  const after = await ownFieldScope(tx, actor, access)
  if (after && [...after].some(id => !before.has(id))) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_MANAGER_INVALID", 422)
}
/** Whether one counts in the timesheet and one's employment dates are not HR's to set for themselves. */
async function refuseOwnRecord(tx: Prisma.TransactionClient, actor: AttendanceReviewer, access: { isAdmin: boolean }, agentId: string) {
  if (access.isAdmin) return
  const own = await tx.mtmAgent.findFirst({ where: { organizationId: actor.organizationId, id: agentId, userId: actor.userId }, select: { id: true } })
  if (own) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_ADMIN_REQUIRED", 403)
}
async function history(tx: Prisma.TransactionClient, organizationId: string, agentIds: string[]): Promise<EmploymentRow[]> {
  if (!agentIds.length) return []
  const rows = await tx.$queryRaw<EmploymentRow[]>`SELECT event."id", event."agentId", event."kind", event."effectiveAt", event."recordedByUserId",
    (SELECT audit."newData"->>'date' FROM mtm_audit_logs AS audit
      WHERE audit."organizationId" = event."organizationId" AND audit."metadataKind" = 'mtm_attendance_employment'
        AND audit."newData"->>'eventId' = event."id" ORDER BY audit."createdAt", audit."id" LIMIT 1) AS "recordedDate"
    FROM workforce_employment_events AS event
    WHERE event."organizationId" = ${organizationId} AND event."agentId" IN (${Prisma.join(agentIds)}) ORDER BY event."effectiveAt", CASE WHEN event."kind" = 'REHIRE' THEN 1 ELSE 0 END, event."id" LIMIT 50001`
  if (rows.length > 50000) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_TOO_LARGE", 422)
  return rows
}
/** The latest hire or re-hire of each person, by the date HR wrote: the start of their work years (leave-year.ts). */
export async function readAttendanceHireDates(tx: Prisma.TransactionClient, organizationId: string, agentIds: string[], timezone: string): Promise<Map<string, string>> {
  const dates = new Map<string, string>()
  for (const event of await history(tx, organizationId, agentIds)) if (event.kind !== "TERMINATION") dates.set(event.agentId, employmentDate(event, timezone))
  return dates
}
/** Since when and, after the last word of the history, till when each of these people works; nobody without a history is here. */
export async function readAttendanceEmploymentSpans(tx: Prisma.TransactionClient, organizationId: string, agentIds: string[], timezone: string): Promise<Map<string, { hiredOn: string | null; leftOn: string | null }>> {
  const spans = new Map<string, { hiredOn: string | null; leftOn: string | null }>()
  for (const event of await history(tx, organizationId, agentIds)) {
    const was = spans.get(event.agentId), date = employmentDate(event, timezone)
    spans.set(event.agentId, event.kind === "TERMINATION" ? { hiredOn: was?.hiredOn ?? null, leftOn: date } : { hiredOn: date, leftOn: null })
  }
  return spans
}
/** Whether a person works by the employment history, since which day and, when they left, till which (employment-exits-store.ts). */
export async function readAttendanceEmploymentState(tx: Prisma.TransactionClient, organizationId: string, agentId: string, timezone: string): Promise<{ state: "NEVER" | "EMPLOYED" | "TERMINATED"; hiredOn: string | null; leftOn: string | null }> {
  const events = await history(tx, organizationId, [agentId]), last = events.at(-1), hire = events.filter(event => event.kind !== "TERMINATION").at(-1)
  if (!last) return { state: "NEVER", hiredOn: null, leftOn: null }
  return { state: last.kind === "TERMINATION" ? "TERMINATED" : "EMPLOYED", hiredOn: hire ? employmentDate(hire, timezone) : null, leftOn: last.kind === "TERMINATION" ? employmentDate(last, timezone) : null }
}
/**
 * The last working day is over: the end of the employment in the history, the card out of the lists, the office sign-in
 * closed — what «dismiss» below does, for an order whose day has come. The caller holds the person's locks. The account of
 * the CRM itself stays: it is closed in Settings → Users. Somebody dismissed by hand meanwhile gets no second event, and an
 * order of an employment that has begun anew since closes nothing.
 */
export async function closeAttendanceEmployment(tx: Prisma.TransactionClient, actor: Pick<AttendanceReviewer, "organizationId" | "userId">, agentId: string, lastDay: string, timezone: string, reason: string): Promise<{ name: string; closedUserId: string | null }> {
  const { organizationId } = actor
  const card = await tx.mtmAgent.findFirstOrThrow({ where: { organizationId, id: agentId }, select: { name: true, status: true, userId: true } })
  const employment = await readAttendanceEmploymentState(tx, organizationId, agentId, timezone)
  if (employment.hiredOn && employment.hiredOn > lastDay) return { name: card.name, closedUserId: null }
  if (employment.state === "EMPLOYED") {
    const event = await appendEvent(tx, { ...actor, principalType: "session" }, agentId, "TERMINATION", lastDay, timezone)
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId, entity: "workforce_employment_event", entityId: event.id,
      action: "MTM_ATTENDANCE_EMPLOYMENT_RECORDED", metadataKind: "mtm_attendance_employment", newData: { reason, date: lastDay, kind: "TERMINATION", eventId: event.id, timezone } } })
  }
  const login = card.userId ? await tx.user.findFirst({ where: { organizationId, id: card.userId, isActive: true }, select: { id: true, role: true, hiddenModules: true, mtmAttendanceAll: true, settingsSections: true } }) : null
  const user = login && isOfficeLogin(login) ? login : null
  if (user) await tx.user.update({ where: { id: user.id }, data: { isActive: false, passwordChangedAt: new Date() } })
  if (card.status !== "INACTIVE") await tx.mtmAgent.update({ where: { organizationId, id: agentId }, data: { status: "INACTIVE" } })
  await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId, entity: "agent", entityId: agentId,
    action: "MTM_ATTENDANCE_EMPLOYEE_DISMISSED", metadataKind: "mtm_attendance_employee_card", oldData: { status: card.status }, newData: { status: "INACTIVE", lastDay, reason } } })
  return { name: card.name, closedUserId: user?.id ?? null }
}
/**
 * When each person first got into the phone app (owner, 2026-11-05: rolling Time
 * out to a thousand people, HR has to see who has not yet). Either signal is
 * enough: they set their own password by the WhatsApp code (the canonical
 * account's CREDENTIAL_CHANGED by the person, or the legacy card's
 * MOBILE_PASSWORD_SET_BY_CODE), or they signed in (MOBILE_LOGIN).
 */
export async function firstAppSignIns(tx: Pick<Prisma.TransactionClient, "$queryRaw">, organizationId: string, cards: ReadonlyArray<{ id: string; userId: string | null }>) {
  const result = new Map<string, string>()
  if (!cards.length) return result
  const keep = (agentId: string, at: Date) => { const iso = at.toISOString(), seen = result.get(agentId); if (!seen || iso < seen) result.set(agentId, iso) }
  const logins = await tx.$queryRaw<Array<{ agentId: string; at: Date }>>`SELECT "agentId", MIN("createdAt") AS at FROM mtm_audit_logs
    WHERE "organizationId" = ${organizationId} AND "agentId" = ANY(${cards.map(card => card.id)}::text[]) AND action IN ('MOBILE_LOGIN', 'MOBILE_PASSWORD_SET_BY_CODE') GROUP BY "agentId"`
  for (const row of logins) keep(row.agentId, row.at)
  const byUser = new Map(cards.flatMap(card => card.userId ? [[card.userId, card.id] as const] : []))
  if (byUser.size) {
    const own = await tx.$queryRaw<Array<{ userId: string; at: Date }>>`SELECT "userId", MIN("createdAt") AS at FROM identity_events
      WHERE "organizationId" = ${organizationId} AND action = 'CREDENTIAL_CHANGED' AND "actorUserId" = "userId" AND application IS NOT NULL
        AND "userId" = ANY(${[...byUser.keys()]}::text[]) GROUP BY "userId"`
    for (const row of own) keep(byUser.get(row.userId)!, row.at)
  }
  return result
}

/** Today's mark per employee for the list: on the job since, on a break, gone at. */
async function todayMarks(tx: Prisma.TransactionClient, organizationId: string, agentIds: string[], today: string) {
  if (!agentIds.length) return new Map<string, AttendanceEmployeeToday>()
  const days = await tx.mtmAgentWorkday.findMany({ where: { organizationId, agentId: { in: agentIds }, workDate: new Date(`${today}T00:00:00.000Z`) },
    select: { agentId: true, status: true, startedAt: true, completedAt: true }, take: ATTENDANCE_DIRECTORY_MAX + 1 })
  return new Map(days.map(day => [day.agentId, { status: day.status, startedAt: day.startedAt?.toISOString() ?? null, completedAt: day.completedAt?.toISOString() ?? null }]))
}
/** The journal line that says HR added this card: a CRM login gets a technical card by itself, and that is not an enrollment. */
export const hrAddedLogWhere = (organizationId: string) => ({ organizationId, metadataKind: "mtm_attendance_employment", OR: [
  { action: { in: ["MTM_ATTENDANCE_EMPLOYEE_CREATED", "MTM_ATTENDANCE_EMPLOYEE_ENROLLED", "MTM_IDENTITY_TIME_ENROLLED"] } },
  { action: "MTM_ATTENDANCE_EMPLOYMENT_RECORDED", newData: { path: ["kind"], equals: "HIRE" } },
] }) satisfies Prisma.MtmAuditLogWhereInput
/** The people «Əməkdaşlar» lists who still work — counted in the timesheet or not. */
export const personnelStaffWhere = (organizationId: string) => ({ organizationId, status: "ACTIVE" as const, ...ATTENDANCE_TRACKED_CARD_WHERE,
  OR: [{ attendanceIncludedFrom: null }, { auditLogs: { some: hrAddedLogWhere(organizationId) } }] }) satisfies Prisma.MtmAgentWhereInput
export async function readAttendanceEmployees(actor: AttendanceReviewer): Promise<AttendanceEmployeeDirectory> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const timezone = await requireAttendanceEmployeeAdmin(tx, actor), organizationId = actor.organizationId
    const users = await tx.user.findMany({ where: { organizationId, isActive: true, anonymizedAt: null }, select: { id: true, name: true, phone: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: ATTENDANCE_DIRECTORY_MAX + 1 })
    const cards = await tx.mtmAgent.findMany({ where: { organizationId }, select: { id: true, name: true, phone: true, position: true, personnelNumber: true, managerId: true, userId: true, role: true, status: true, attendanceParticipant: true, attendanceExcluded: true, attendanceIncludedFrom: true, teamId: true, team: { select: { name: true } }, departmentId: true, department: { select: { name: true } },
      user: { select: { identityAccount: { select: { cutoverAt: true, phoneClaim: { select: { normalizedPhone: true } } } } } },
      identityActorBinding: { select: { account: { select: { cutoverAt: true, phoneClaim: { select: { normalizedPhone: true } } } } } },
      auditLogs: { where: hrAddedLogWhere(organizationId), select: { id: true }, take: 1 },
    }, orderBy: [{ name: "asc" }, { id: "asc" }], take: ATTENDANCE_DIRECTORY_MAX + 1 })
    const teams = await tx.mtmTeam.findMany({ where: { organizationId }, select: { id: true, name: true, departmentId: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: ATTENDANCE_DIRECTORY_MAX + 1 })
    const departments = await tx.mtmDepartment.findMany({ where: { organizationId }, select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: ATTENDANCE_DIRECTORY_MAX + 1 })
    // Zeytun alone has about 1000 people (2026-11-05): at 1000 the whole list refused.
    if (users.length > ATTENDANCE_DIRECTORY_MAX || cards.length > ATTENDANCE_DIRECTORY_MAX || teams.length > ATTENDANCE_DIRECTORY_MAX || departments.length > ATTENDANCE_DIRECTORY_MAX) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_TOO_LARGE", 422)
    // A CRM login receives a technical attendance card automatically; it is
    // not an HR enrollment. Keep pre-automation manual staff and explicit HR
    // additions, including staff excluded from tracking or later dismissed.
    // Neither the user's CRM role nor a missing job title proves membership.
    const tracked = cards.filter(card => isAttendanceTrackedCard(card)
      && (card.attendanceIncludedFrom === null || card.auditLogs.length > 0))
    // Everyone the timesheet lists has a number (owner, 2026-11-03: «Да, всем
    // в табеле»), this list and the CRM users tracked automatically alike:
    // whoever got there by a path that issues none — a CRM user's card comes
    // from a database trigger — gets theirs here, once.
    const timesheet = cards.filter(card => isAttendanceTrackedCard(card) && !card.personnelNumber).map(card => card.id)
    const issued = await issueAttendancePersonnelNumbers(tx, { organizationId, actorUserId: actor.userId, agentIds: timesheet })
    for (const card of tracked) card.personnelNumber ??= issued.get(card.id) ?? null
    const events = await history(tx, organizationId, tracked.map(card => card.id))
    const participation = await readAttendanceParticipationHistory(tx, organizationId, tracked.map(card => card.id))
    const latestParticipation = new Map(participation.map(event => [event.agentId, event.id]))
    const names = new Map(users.map(user => [user.id, user.name])), phones = new Map(users.map(user => [user.id, user.phone]))
    const marks = await todayMarks(tx, organizationId, tracked.map(card => card.id), currentDateKey(new Date(), timezone))
    const signedIn = await firstAppSignIns(tx, organizationId, tracked)
    const managers = cards.filter(card => card.status === "ACTIVE" && (ATTENDANCE_MANAGER_ROLES as readonly string[]).includes(card.role))
      .map(card => ({ id: card.id, name: card.name, position: card.position ?? null }))
    const company = await tx.organization.findUnique({ where: { id: organizationId }, select: { slug: true } })
    // Who can open the program on a computer: the seats of the plan. Employees are not among them (crm-seat-policy.ts).
    const programUsers = await tx.user.count({ where: { ...identityCrmSeatUserWhere(organizationId), isActive: true, anonymizedAt: null, role: { not: "reviewer" } } })
    return { timezone, companySlug: company?.slug ?? null, programUsers, teams, departments, managers, users: users.map(user => {
      const linked = cards.filter(card => card.userId === user.id), card = linked[0]
      return { id: user.id, name: user.name, existingRole: card?.role ?? null, existingTeamId: card?.teamId ?? null,
        eligible: false }
    }), employees: tracked.map(card => ({ id: card.id, name: card.name, role: card.role, status: card.status, teamName: card.team?.name ?? null,
      departmentId: card.departmentId, departmentName: card.department?.name ?? null, position: card.position ?? null, personnelNumber: card.personnelNumber ?? null, teamId: card.teamId, managerId: card.managerId,
      phone: identityDirectoryPhone({ userAccount: card.user?.identityAccount, boundAccount: card.identityActorBinding?.account, legacyPhone: card.phone ?? (card.userId ? phones.get(card.userId) ?? null : null) }), todayMark: marks.get(card.id) ?? null,
      timeSince: signedIn.get(card.id) ?? null,
      included: !card.attendanceExcluded, participationVersion: latestParticipation.get(card.id) ?? null, includedFrom: card.attendanceIncludedFrom?.toISOString() ?? null,
      history: events.filter(event => event.agentId === card.id).map(event => ({ id: event.id, kind: event.kind,
        // A termination instant is the start of the day after the last work day.
        date: employmentDate(event, timezone),
        at: event.effectiveAt.toISOString(), byName: names.get(event.recordedByUserId) ?? null })) })) }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 })
}
export async function setAttendanceParticipation(actor: AttendanceReviewer, raw: unknown) {
  const parsed = AttendanceParticipationInputSchema.safeParse(raw)
  if (!parsed.success) throw new AttendanceRequestError("MTM_ATTENDANCE_PARTICIPATION_INVALID", 400)
  const input = parsed.data, organizationId = actor.organizationId
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await refuseOwnRecord(tx, actor, await attendanceEmployeeManager(tx, actor), input.agentId)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-attendance-participation-request:${organizationId}:${input.clientRequestId}`}, 0))`
    // Match workday writers and month close: canonical employee locks precede
    // the source fence, so a close cannot hold our row while waiting on us.
    await lockMtmWorkdayTransitions(tx, { organizationId, agentId: input.agentId })
    await lockAttendanceRequests(tx, { organizationId, agentId: input.agentId })
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`mtm-attendance-month-snapshot:${organizationId}`}, 0))`
    const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex")
    const [receipt] = await tx.$queryRaw<Array<{ id: string; createdBy: string; requestHash: string }>>`
      SELECT id, "createdBy", "requestHash" FROM mtm_attendance_participation_events
      WHERE "organizationId" = ${organizationId} AND "requestId" = ${input.clientRequestId}`
    if (receipt) {
      if (receipt.createdBy !== actor.userId || receipt.requestHash !== hash) throw new AttendanceRequestError("MTM_ATTENDANCE_PARTICIPATION_REPLAY_MISMATCH")
      return { eventId: receipt.id, idempotent: true }
    }
    const [card] = await tx.$queryRaw<Array<{ attendanceExcluded: boolean }>>`
      SELECT "attendanceExcluded" FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${input.agentId}
        AND ${attendanceTrackedCardSql()} FOR UPDATE`
    if (!card) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
    const [previous] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM mtm_attendance_participation_events
      WHERE "organizationId" = ${organizationId} AND "agentId" = ${input.agentId} ORDER BY "effectiveAt" DESC, id DESC LIMIT 1`
    if ((previous?.id ?? null) !== input.previousEventId || input.included === !card.attendanceExcluded) throw new AttendanceRequestError("MTM_ATTENDANCE_PARTICIPATION_CHANGED")
    const eventId = randomUUID()
    // The insert trigger updates only attendanceExcluded. Its deferred guard
    // refuses an exclusion write without a matching immutable history event.
    await tx.$executeRaw`INSERT INTO mtm_attendance_participation_events
      (id, "organizationId", "agentId", included, "previousEventId", "requestId", "requestHash", "createdBy")
      VALUES (${eventId}, ${organizationId}, ${input.agentId}, ${input.included}, ${input.previousEventId}, ${input.clientRequestId}, ${hash}, ${actor.userId})`
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId: input.agentId,
      action: "MTM_ATTENDANCE_PARTICIPATION_CHANGED", entity: "attendance_participation_event", entityId: eventId,
      metadataKind: "mtm_attendance_participation", oldData: { included: !card.attendanceExcluded },
      newData: { clientRequestId: input.clientRequestId, eventId, included: input.included } } })
    return { eventId, idempotent: false }
  }, { timeout: 15_000 })
}
async function lockOperation(tx: Prisma.TransactionClient, actor: AttendanceReviewer, operationId: string, input: unknown) {
  await tx.$executeRaw`SELECT set_config('lock_timeout', '3s', true)`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-attendance-employee:${actor.organizationId}:${operationId}`}, 0))`
  const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex")
  const receipts = await tx.mtmAuditLog.findMany({ where: { organizationId: actor.organizationId, metadataKind: "mtm_attendance_employment", newData: { path: ["clientRequestId"], equals: operationId } }, select: { actorUserId: true, entityId: true, newData: true }, take: 2 })
  if (receipts.length > 1) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_CHANGED")
  const receipt = receipts[0]
  if (receipt && (receipt.actorUserId !== actor.userId || (receipt.newData as Record<string, unknown>)?.hash !== hash)) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_REPLAY_MISMATCH")
  return { hash, receipt }
}
async function appendEvent(tx: Prisma.TransactionClient, actor: AttendanceReviewer, agentId: string, kind: EmploymentRow["kind"], date: string, timezone: string) {
  let effectiveAt: Date
  try { effectiveAt = localDateTimeToUnambiguousUtc(`${kind === "TERMINATION" ? addDateKeyDays(date, 1) : date}T00:00`, timezone) }
  catch { throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_DATE_INVALID", 400) }
  try { return await recordWorkforceEmploymentEventInTransaction(tx, { organizationId: actor.organizationId, recordedByUserId: actor.userId, event: { agentId, kind, effectiveAt }, audit: { actorUserId: actor.userId } }) }
  catch (error) { if (error instanceof WorkforceEmploymentHistoryError) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_HISTORY_CHANGED"); throw error }
}
export async function enrollAttendanceEmployee(actor: AttendanceReviewer, raw: unknown) {
  const parsed = AttendanceEmployeeEnrollmentSchema.safeParse(raw)
  if (!parsed.success) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_INVALID", 400)
  const input = parsed.data, organizationId = actor.organizationId
  return prisma.$transaction(async tx => {
    const timezone = await requireAttendanceEmployeeAdmin(tx, actor)
    const { hash, receipt } = await lockOperation(tx, actor, input.clientRequestId, { type: "ENROLL", ...input })
    if (receipt) {
      if (!receipt.entityId) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_CHANGED")
      return { agentId: receipt.entityId, idempotent: true }
    }
    await tx.$queryRaw`SELECT "id" FROM users WHERE "organizationId" = ${organizationId} AND "id" = ${input.userId} FOR UPDATE`
    const user = await tx.user.findFirst({ where: { organizationId, id: input.userId, isActive: true, anonymizedAt: null }, select: { name: true, email: true, passwordHash: true } })
    if (!user?.email || !user.passwordHash) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_USER_UNAVAILABLE", 409)
    await tx.$queryRaw`SELECT "id" FROM mtm_agents WHERE "organizationId" = ${organizationId} AND "userId" = ${input.userId} FOR UPDATE`
    const cards = await tx.mtmAgent.findMany({ where: { organizationId, userId: input.userId }, select: { id: true, role: true, status: true, teamId: true, attendanceParticipant: true }, take: 2 })
    if (cards.length > 1 || (cards[0] && (cards[0].status !== "ACTIVE" || cards[0].attendanceParticipant || cards[0].role === "AGENT"))) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_ALREADY_TRACKED")
    if (cards[0] && cards[0].teamId !== input.teamId) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_TEAM_CHANGED")
    if (input.teamId && !await tx.mtmTeam.findFirst({ where: { organizationId, id: input.teamId }, select: { id: true } })) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_TEAM_CHANGED")
    let agentId = cards[0]?.id
    if (!agentId) {
      if (await tx.mtmAgent.findFirst({ where: { organizationId, email: user.email }, select: { id: true } })) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_IDENTITY_CONFLICT")
      agentId = randomUUID()
      await tx.mtmAgent.create({ data: { id: agentId, organizationId, userId: input.userId, name: user.name, email: user.email, teamId: input.teamId,
        role: "EMPLOYEE", status: "ACTIVE", attendanceParticipant: true, canPlanOwnRoutes: false, canSelfPublishRoutes: false } })
    } else {
      await tx.mtmAgent.update({ where: { organizationId, id: agentId }, data: { attendanceParticipant: true } })
    }
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`workforce-employment:${organizationId}:${agentId}`}))`
    const previous = await history(tx, organizationId, [agentId])
    const event = !previous.length ? await appendEvent(tx, actor, agentId, "HIRE", input.hireDate, timezone) : null
    if (previous.length && (previous[0].kind !== "HIRE" || employmentDate(previous[0], timezone) !== input.hireDate)) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_HISTORY_CHANGED")
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId, entity: "agent", entityId: agentId,
      action: "MTM_ATTENDANCE_EMPLOYEE_ENROLLED", metadataKind: "mtm_attendance_employment", newData: { clientRequestId: input.clientRequestId, hash, reason: input.reason, userId: input.userId, hireDate: input.hireDate, ...(event ? { eventId: event.id, date: input.hireDate, timezone } : {}) } } })
    await issueAttendancePersonnelNumbers(tx, { organizationId, actorUserId: actor.userId, agentIds: [agentId] })
    return { agentId, idempotent: false }
  }, { timeout: 15_000 })
}
export async function recordAttendanceEmployment(actor: AttendanceReviewer, raw: unknown) {
  const parsed = AttendanceEmploymentInputSchema.safeParse(raw)
  if (!parsed.success) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_INVALID", 400)
  const input = parsed.data, organizationId = actor.organizationId
  return prisma.$transaction(async tx => {
    const access = await attendanceEmployeeManager(tx, actor), timezone = access.timezone
    await refuseOwnRecord(tx, actor, access, input.agentId)
    const { hash, receipt } = await lockOperation(tx, actor, input.clientRequestId, { type: "EMPLOYMENT", ...input })
    if (receipt) {
      if (!receipt.entityId) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_CHANGED")
      return { eventId: receipt.entityId, idempotent: true }
    }
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`workforce-employment:${organizationId}:${input.agentId}`}))`
    const card = await tx.mtmAgent.findFirst({ where: { organizationId, id: input.agentId, ...ATTENDANCE_TRACKED_CARD_WHERE }, select: { id: true } })
    if (!card) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
    const previous = await history(tx, organizationId, [input.agentId])
    if ((previous.at(-1)?.id ?? null) !== input.previousEventId) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_HISTORY_CHANGED")
    const event = await appendEvent(tx, actor, input.agentId, input.kind, input.date, timezone)
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId: input.agentId, entity: "workforce_employment_event", entityId: event.id,
      action: "MTM_ATTENDANCE_EMPLOYMENT_RECORDED", metadataKind: "mtm_attendance_employment", newData: { clientRequestId: input.clientRequestId, hash, reason: input.reason, date: input.date, kind: input.kind, eventId: event.id, timezone } } })
    return { eventId: event.id, idempotent: false }
  }, { timeout: 15_000 })
}

/**
 * Personnel → Employees → card (owner, 2026-10-15): job title, department and
 * manager — what «Forma N-1t» and every HR list need. The department is the
 * card's MTM team and the manager its `managerId`, the same links MTM reads:
 * the manager approves this person's requests. Tenant administration only.
 */
export async function updateAttendanceEmployeeCard(actor: AttendanceReviewer, raw: unknown) {
  const parsed = AttendanceEmployeeCardSchema.safeParse(raw)
  if (!parsed.success) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_INVALID", 400)
  const input = parsed.data, organizationId = actor.organizationId
  return prisma.$transaction(async tx => {
    const access = await attendanceEmployeeManager(tx, actor), scopeBefore = await ownFieldScope(tx, actor, access)
    const [card] = await tx.$queryRaw<Array<{ position: string | null; teamId: string | null; departmentId: string | null; managerId: string | null }>>`
      SELECT "position", "teamId", "departmentId", "managerId" FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${input.agentId}
        AND ${attendanceTrackedCardSql()} FOR UPDATE`
    if (!card) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
    if (input.managerId) {
      const manager = await tx.mtmAgent.findFirst({ where: { organizationId, id: input.managerId, status: "ACTIVE", role: { in: [...ATTENDANCE_MANAGER_ROLES] } }, select: { id: true } })
      if (!manager || await managerAssignmentCreatesCycle(tx, { organizationId, agentId: input.agentId, managerId: input.managerId })) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_MANAGER_INVALID", 422)
    }
    const { teamId, departmentId } = await resolveAttendanceUnit(tx, organizationId, input, card.departmentId)
    const next = { position: input.position, teamId, departmentId, managerId: input.managerId }
    if (next.position === card.position && next.teamId === card.teamId && next.departmentId === card.departmentId && next.managerId === card.managerId) return { agentId: input.agentId, eventId: input.agentId, idempotent: true }
    await tx.mtmAgent.update({ where: { organizationId, id: input.agentId }, data: next })
    await refuseWiderFieldScope(tx, actor, access, scopeBefore)
    const audit = await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId: input.agentId, entity: "agent", entityId: input.agentId,
      action: "MTM_ATTENDANCE_EMPLOYEE_CARD_CHANGED", metadataKind: "mtm_attendance_employee_card", oldData: card, newData: next }, select: { id: true } })
    return { agentId: input.agentId, eventId: audit.id, idempotent: false }
  }, { timeout: 15_000 })
}

/** One lock per organization for unit names: creating a unit by name and renaming one (attendance-unit-rename.ts) take it, so neither makes namesakes. */
export async function lockAttendanceUnitNames(tx: Prisma.TransactionClient, organizationId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-attendance-unit-names:${organizationId}`}, 0))`
}
/**
 * Where a card sits (owner, 2026-10-22: «тут есть отдел, но нет департамента»):
 * a department and a section (şöbə, an MTM team) in it, each an existing one or
 * a new one typed by name. A section belongs to one department, so picking it
 * names the department too; a section outside any department joins the one it
 * was picked under. `current` is the card's department, kept when a tab opened
 * before departments sends none.
 */
export async function resolveAttendanceUnit(tx: Prisma.TransactionClient, organizationId: string, input: AttendanceUnitInput, current: string | null = null) {
  const named = input.newDepartmentName !== undefined || input.departmentId !== undefined
  // A name looked up and created here must not race a rename to the same name.
  if (input.newDepartmentName || input.newTeamName) await lockAttendanceUnitNames(tx, organizationId)
  let departmentId: string | null
  if (input.newDepartmentName) {
    // A department typed again by name is the same department.
    const existing = await tx.mtmDepartment.findFirst({ where: { organizationId, name: { equals: input.newDepartmentName, mode: "insensitive" } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true } })
    departmentId = existing?.id ?? (await tx.mtmDepartment.create({ data: { organizationId, name: input.newDepartmentName }, select: { id: true } })).id
  } else if (input.departmentId) {
    if (!await tx.mtmDepartment.findFirst({ where: { organizationId, id: input.departmentId }, select: { id: true } })) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_TEAM_CHANGED")
    departmentId = input.departmentId
  } else departmentId = input.departmentId === null ? null : current
  let team: { id: string; departmentId: string | null } | null = null
  if (input.newTeamName) {
    // A section typed again by name is the same section — the one in this
    // department, else one outside any; a namesake in another department is not it.
    const namesakes = await tx.mtmTeam.findMany({ where: { organizationId, name: { equals: input.newTeamName, mode: "insensitive" } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, departmentId: true }, take: 50 })
    team = namesakes.find(section => section.departmentId === departmentId) ?? namesakes.find(section => !section.departmentId) ?? (named ? null : namesakes[0] ?? null)
      ?? await tx.mtmTeam.create({ data: { organizationId, name: input.newTeamName, departmentId }, select: { id: true, departmentId: true } })
  } else if (input.teamId) {
    team = await tx.mtmTeam.findFirst({ where: { organizationId, id: input.teamId }, select: { id: true, departmentId: true } })
    if (!team) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_TEAM_CHANGED")
  }
  if (team?.departmentId) {
    if (named && departmentId && departmentId !== team.departmentId) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_SECTION_ELSEWHERE", 409)
    departmentId = team.departmentId
  } else if (team && departmentId) await tx.mtmTeam.updateMany({ where: { organizationId, id: team.id, departmentId: null }, data: { departmentId } })
  return { teamId: team?.id ?? null, departmentId }
}
/** The first HIRE of a card created a moment ago, recorded the way the history form records it. */
export async function recordAttendanceInitialHire(tx: Prisma.TransactionClient, actor: AttendanceReviewer, agentId: string, date: string, timezone: string) {
  const organizationId = actor.organizationId
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`workforce-employment:${organizationId}:${agentId}`}))`
  if ((await history(tx, organizationId, [agentId])).length) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_HISTORY_CHANGED")
  const event = await appendEvent(tx, actor, agentId, "HIRE", date, timezone)
  await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId, entity: "workforce_employment_event", entityId: event.id,
    action: "MTM_ATTENDANCE_EMPLOYMENT_RECORDED", metadataKind: "mtm_attendance_employment", newData: { date, kind: "HIRE", eventId: event.id, timezone } } })
  return event
}

/** CRM roles whose login HR may change from Personnel. An administrator's
 * sign-in stays with Settings → Users, where it is protected by its own rules. */
const LOGIN_LOCKED_ROLES = new Set(["admin", "superadmin"])
/** The address a CRM user gets when HR gives no email (as Personnel → Add employee). */
const NO_EMAIL_DOMAIN = "invalid.local"
const realEmail = (email: string | null | undefined) => email && !email.endsWith(`@${NO_EMAIL_DOMAIN}`) ? email : null
const SICK_KINDS = new Set(["SICK_LEAVE", "UNPAID_SICK"])

/** Personnel → Employees → one employee's page (owner, 2026-10-16). */
export async function readAttendanceEmployee(actor: AttendanceReviewer, agentId: string, now = new Date()): Promise<AttendanceEmployeeDetail> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const access = await attendanceEmployeeManager(tx, actor), timezone = access.timezone, organizationId = actor.organizationId
    const card = await tx.mtmAgent.findFirst({ where: { organizationId, id: agentId, ...ATTENDANCE_TRACKED_CARD_WHERE },
      select: { id: true, name: true, phone: true, email: true, role: true, status: true, position: true, personnelNumber: true, workPhone: true, teamId: true, managerId: true, attendanceExcluded: true, team: { select: { name: true } }, departmentId: true, department: { select: { name: true } },
        user: { select: { id: true, name: true, phone: true, email: true, role: true, hiddenModules: true, mtmAttendanceAll: true, settingsSections: true, isActive: true, anonymizedAt: true, identityAccount: { select: { cutoverAt: true, phoneClaim: { select: { normalizedPhone: true } } } } } },
        identityActorBinding: { select: { account: { select: { cutoverAt: true, phoneClaim: { select: { normalizedPhone: true } } } } } } } })
    if (!card) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
    const [teams, departments, managerCards, events, participation] = await Promise.all([
      tx.mtmTeam.findMany({ where: { organizationId }, select: { id: true, name: true, departmentId: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 1000 }),
      tx.mtmDepartment.findMany({ where: { organizationId }, select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 1000 }),
      tx.mtmAgent.findMany({ where: { organizationId, status: "ACTIVE", role: { in: [...ATTENDANCE_MANAGER_ROLES] }, NOT: { id: agentId } }, select: { id: true, name: true, position: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 1000 }),
      history(tx, organizationId, [agentId]),
      readAttendanceParticipationHistory(tx, organizationId, [agentId]),
    ])
    const recorders = await tx.user.findMany({ where: { organizationId, id: { in: [...new Set(events.map(event => event.recordedByUserId))] } }, select: { id: true, name: true } })
    const names = new Map(recorders.map(user => [user.id, user.name]))
    const today = currentDateKey(now, timezone), from = `${today.slice(0, 7)}-01`
    // The month so far, from the same projection as the timesheet.
    let month: AttendanceEmployeeDetail["month"] = null
    try {
      const report = await readAttendanceProjectionInTransaction(tx, { organizationId, authorizedEmployeeIds: [agentId], query: { from, to: today, employeeId: agentId, form: "ALL" }, now })
      const rows = report.rows, summary = summarizeMtmAttendanceRows(rows)
      month = { from, to: today, workedDays: summary.arrivedCount, workedSeconds: summary.workedSeconds, lateCount: summary.lateCount, absentCount: summary.absentCount,
        leaveDays: rows.filter(row => row.dayKind && ["PAID_LEAVE", "UNPAID_LEAVE"].includes(row.dayKind.group) && !SICK_KINDS.has(row.dayKind.key)).length,
        sickDays: rows.filter(row => row.dayKind && SICK_KINDS.has(row.dayKind.key)).length, isComplete: summary.isComplete }
    } catch (error) {
      // A refused projection (too large, invalid facts) leaves the month blank; a database error ends the read.
      if (!(error instanceof Error) || !error.message.startsWith("MTM_ATTENDANCE_")) throw error
    }
    const marks = await todayMarks(tx, organizationId, [agentId], today)
    // A deleted CRM user's login is nobody's: the card's own number is what HR sees and edits
    // (Zeytun, 2026-11-19: the page showed the deleted user's old number, and every save failed).
    const deletedUser = card.user?.anonymizedAt != null
    const phone = identityDirectoryPhone({ userAccount: deletedUser ? undefined : card.user?.identityAccount, boundAccount: card.identityActorBinding?.account, legacyPhone: card.phone ?? (deletedUser ? null : card.user?.phone) ?? null })
    const preparationCard = card.user?.identityAccount?.cutoverAt || card.identityActorBinding?.account.cutoverAt
      ? { ...card, phone, email: null, user: card.user ? { ...card.user, phone, email: null } : null } : card
    const preparation = await readAttendanceEmployeePreparation(tx, { organizationId, agentId, date: today }, preparationCard, now)
    return { timezone, today, teams, departments, preparation, managers: managerCards.map(manager => ({ id: manager.id, name: manager.name, position: manager.position ?? null })), month,
      employee: { id: card.id, name: card.user?.name ?? card.name, phone, email: realEmail(card.email) ?? realEmail(card.user?.email),
        role: card.role, status: card.status, crmRole: deletedUser ? null : card.user?.role ?? null, loginEditable: (access.isAdmin || hrMayChangeLogin(card.role, deletedUser ? null : card.user)) && (deletedUser ? !card.identityActorBinding?.account.cutoverAt
          : !card.user?.identityAccount?.cutoverAt && !card.identityActorBinding?.account.cutoverAt && (!card.user || !LOGIN_LOCKED_ROLES.has(card.user.role))),
        position: card.position ?? null, personnelNumber: card.personnelNumber ?? null, workPhone: card.workPhone ?? null, teamId: card.teamId, teamName: card.team?.name ?? null, departmentId: card.departmentId, departmentName: card.department?.name ?? null, managerId: card.managerId,
        included: !card.attendanceExcluded, participationVersion: participation.at(-1)?.id ?? null, todayMark: marks.get(agentId) ?? null,
        history: events.map(event => ({ id: event.id, kind: event.kind, date: employmentDate(event, timezone), at: event.effectiveAt.toISOString(), byName: names.get(event.recordedByUserId) ?? null })) } }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 })
}

/**
 * One save for the employee page: the name (on the CRM user and the card), the
 * sign-in phone and email when HR may change them, job title, department,
 * manager, and — while there is no history yet — the hire date.
 */
export async function updateAttendanceEmployee(actor: AttendanceReviewer, agentId: string, raw: unknown) {
  const parsed = AttendanceEmployeeProfileSchema.safeParse(raw)
  if (!parsed.success) throw new AttendanceRequestError(parsed.error.issues.some(issue => issue.path[0] === "phone") ? "MTM_ATTENDANCE_EMPLOYEE_PHONE_INVALID"
    : parsed.error.issues.some(issue => issue.path[0] === "workPhone") ? "MTM_ATTENDANCE_EMPLOYEE_WORK_PHONE_INVALID" : "MTM_ATTENDANCE_EMPLOYEE_INVALID", 400)
  const input = parsed.data, organizationId = actor.organizationId
  const editsLogin = input.phone !== undefined || input.email !== undefined
  const save = async (tx: Prisma.TransactionClient) => {
    // All profile writes share this lock: a metadata-only save must not take
    // actor→User locks while a phone writer holds User→actor locks.
    await tx.$executeRaw`SELECT set_config('lock_timeout', '3s', true)`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'identity-registry:' + organizationId}, 0))`
    const access = await attendanceEmployeeManager(tx, actor), timezone = access.timezone, scopeBefore = await ownFieldScope(tx, actor, access)
    const [card] = await tx.$queryRaw<Array<{ name: string; role: string; phone: string | null; email: string | null; userId: string | null; position: string | null; personnelNumber: string | null; workPhone: string | null; teamId: string | null; departmentId: string | null; managerId: string | null }>>`
      SELECT name, "role", phone, email, "userId", "position", "personnelNumber", "workPhone", "teamId", "departmentId", "managerId" FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${agentId}
        AND ${attendanceTrackedCardSql()} FOR UPDATE`
    if (!card) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
    if (card.userId) await tx.$queryRaw`SELECT id FROM users WHERE "organizationId" = ${organizationId} AND id = ${card.userId} FOR UPDATE`
    // A deleted user's tombstone is not written to and locks nothing: the card stands alone.
    const user = card.userId ? await tx.user.findFirst({ where: { organizationId, id: card.userId, anonymizedAt: null }, select: { id: true, name: true, phone: true, email: true, role: true, hiddenModules: true, mtmAttendanceAll: true, settingsSections: true } }) : null
    const beforePhone = card.phone ?? user?.phone ?? null, beforeEmail = realEmail(card.email) ?? realEmail(user?.email) ?? null
    const phoneChange = input.phone !== undefined && input.phone !== beforePhone
    const emailChange = input.email !== undefined && input.email !== beforeEmail
    if ((phoneChange || emailChange) && user && LOGIN_LOCKED_ROLES.has(user.role)) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_LOGIN_LOCKED", 403)
    if (!access.isAdmin && (((phoneChange || emailChange) && !hrMayChangeLogin(card.role, user))
      || (user && LOGIN_LOCKED_ROLES.has(user.role) && input.name !== user.name))) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_LOGIN_LOCKED", 403)
    if (phoneChange) {
      if (await readLegacyPhoneAssignmentBoundaryInTransaction(tx, organizationId, input.phone!) !== "LEGACY") {
        throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_LOGIN_LOCKED", 409)
      }
      // The number signs a person in: two people with one number in one module would both be
      // refused the code. The same person's card in the other module may share it (2026-12-08).
      if (await phoneTakenInModule(tx, organizationId, input.phone!, agentId, card.role)) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_PHONE_TAKEN", 409)
    }
    if (emailChange && input.email) {
      // Another person's CRM login or field card with this email would sign in as them.
      if (await tx.user.findFirst({ where: { organizationId, email: input.email, ...(user ? { NOT: { id: user.id } } : {}) }, select: { id: true } })
        || await tx.mtmAgent.findFirst({ where: { organizationId, email: input.email, NOT: { id: agentId } }, select: { id: true } })) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_EMAIL_TAKEN", 409)
    }
    if (input.managerId) {
      const manager = await tx.mtmAgent.findFirst({ where: { organizationId, id: input.managerId, status: "ACTIVE", role: { in: [...ATTENDANCE_MANAGER_ROLES] } }, select: { id: true } })
      if (!manager || await managerAssignmentCreatesCycle(tx, { organizationId, agentId, managerId: input.managerId })) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_MANAGER_INVALID", 422)
    }
    // The personnel number is issued, never typed (`attendance-personnel-number.ts`):
    // a tab opened before 2026-11-03 still sends the field, and it changes nothing.
    const personnelNumber = card.personnelNumber
    const { teamId, departmentId } = await resolveAttendanceUnit(tx, organizationId, input, card.departmentId)
    // The CRM user needs an address; without a real one it keeps one that reaches nobody.
    const userEmail = emailChange ? input.email ?? `staff-${randomUUID()}@${NO_EMAIL_DOMAIN}` : undefined
    if (user) await tx.user.update({ where: { id: user.id }, data: { name: input.name, ...(phoneChange ? { phone: input.phone } : {}), ...(userEmail ? { email: userEmail } : {}) } })
    // A tab opened before the work phone sends no such field: the card keeps its number.
    const workPhone = input.workPhone === undefined ? card.workPhone : input.workPhone
    await tx.mtmAgent.update({ where: { organizationId, id: agentId }, data: { name: input.name, position: input.position, personnelNumber, workPhone, teamId, departmentId, managerId: input.managerId,
      ...(phoneChange ? { phone: input.phone } : {}), ...(emailChange ? { email: input.email ?? null } : {}) } })
    await refuseWiderFieldScope(tx, actor, access, scopeBefore)
    const hire = input.hireDate && !(await history(tx, organizationId, [agentId])).length ? await recordAttendanceInitialHire(tx, actor, agentId, input.hireDate, timezone) : null
    const before = { name: user?.name ?? card.name, phone: beforePhone, email: beforeEmail, position: card.position, personnelNumber: card.personnelNumber, workPhone: card.workPhone, teamId: card.teamId, departmentId: card.departmentId, managerId: card.managerId }
    const after = { name: input.name, phone: phoneChange ? input.phone! : beforePhone, email: emailChange ? input.email ?? null : beforeEmail, position: input.position, personnelNumber, workPhone, teamId, departmentId, managerId: input.managerId }
    const audit = await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId, entity: "agent", entityId: agentId,
      action: "MTM_ATTENDANCE_EMPLOYEE_UPDATED", metadataKind: "mtm_attendance_employee_card", oldData: before,
      newData: { ...after, ...(hire ? { hireEventId: hire.id, hireDate: input.hireDate } : {}) } }, select: { id: true } })
    if (editsLogin && user) await logAudit(organizationId, "user_updated", "user", user.id, after.email ?? after.name, {
      userId: actor.userId, oldValue: { name: before.name, phone: before.phone, email: before.email },
      newValue: { name: after.name, phone: after.phone, email: after.email, source: "personnel" } }, tx)
    return { auditId: audit.id, userId: user?.id ?? null, before, after }
  }
  const result = !editsLogin ? await prisma.$transaction(save, { timeout: 15_000 }) : await (async () => {
    // Admission precedes target credential inspection. Repeat authorization
    // inside save after the fence; no locks survive this separate preflight.
    const deletedUser = await runWithTenant(organizationId, () => prisma.$transaction(async tx => {
      await requireAttendanceEmployeeAdmin(tx, actor)
      const target = await tx.mtmAgent.findFirst({ where: { organizationId, id: agentId, ...ATTENDANCE_TRACKED_CARD_WHERE }, select: { id: true, identityActorBinding: { select: { userId: true } }, user: { select: { anonymizedAt: true } } } })
      if (!target) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
      return target.user?.anonymizedAt != null && !target.identityActorBinding
    }, { timeout: 15_000 }))
    // The credential fence calls a card on a deleted user unavailable and refused every save
    // (Zeytun, 2026-11-19). Such a card is nobody's login: save() takes the registry lock itself,
    // checks the number is free and writes it to the card only.
    if (deletedUser) return await runWithTenant(organizationId, () => prisma.$transaction(save, { timeout: 15_000 }))
    const fenced = await runWithTenant(organizationId, () => withLegacyCredentialMaintenance(prisma, organizationId,
      [{ kind: "ACTOR", actorId: agentId }], save))
    if (!fenced.allowed) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_LOGIN_LOCKED", 409)
    return fenced.value
  })()
  if (!editsLogin && result.userId) await logAudit(organizationId, "user_updated", "user", result.userId, result.after.email ?? result.after.name, {
    userId: actor.userId, oldValue: { name: result.before.name, phone: result.before.phone, email: result.before.email },
    newValue: { name: result.after.name, phone: result.after.phone, email: result.after.email, source: "personnel" } })
  return { agentId, eventId: result.auditId, idempotent: false }
}

/** Calendar entries that record a person's own leave or absence: history, like the agent delete counts them. */
const HISTORY_CALENDAR_SOURCES = ["HRM", "WORKFORCE_LEAVE", "WORKFORCE_ABSENCE"]

/**
 * Personnel → employee page → remove (owner, 2026-10-16: «где удаление
 * сотрудников»), by the rule the owner set for MTM agents on 2026-10-06:
 * - DELETE: only someone with no work history (added by mistake). The card goes
 *   for good; the office employee's CRM login is switched off first.
 * - DISMISS: someone with history is let go instead — a TERMINATION on their
 *   last working day, the card inactive, the office login switched off. Their
 *   marks stay for the timesheet.
 * A CRM user Personnel did not add (an administrator, a sales manager) is not
 * removed here: their account belongs to Settings → Users.
 */
export async function removeAttendanceEmployee(actor: AttendanceReviewer, agentId: string, raw: unknown) {
  const parsed = AttendanceEmployeeRemoveSchema.safeParse(raw)
  if (!parsed.success) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_INVALID", 400)
  const input = parsed.data, organizationId = actor.organizationId
  const result = await prisma.$transaction(async tx => {
    const access = await attendanceEmployeeManager(tx, actor), timezone = access.timezone
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`workforce-employment:${organizationId}:${agentId}`}))`
    const [card] = await tx.$queryRaw<Array<{ name: string; userId: string | null; status: string }>>`
      SELECT name, "userId", status FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${agentId} AND ${attendanceTrackedCardSql()} FOR UPDATE`
    if (!card) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
    if (card.userId) await tx.$queryRaw`SELECT id FROM users WHERE "organizationId" = ${organizationId} AND id = ${card.userId} FOR UPDATE`
    const user = card.userId ? await tx.user.findFirst({ where: { organizationId, id: card.userId }, select: { id: true, role: true, isActive: true, hiddenModules: true, mtmAttendanceAll: true, settingsSections: true } }) : null
    if (user && user.role !== OFFICE_EMPLOYEE_CRM_ROLE) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_CRM_USER", 409)
    if (user?.id === actor.userId) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_CRM_USER", 409)
    if (user && !access.isAdmin && !isOfficeLogin(user)) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_CRM_USER", 409)
    // The office login goes first: the database keeps an active user's card.
    const closeLogin = async () => { if (user?.isActive) await tx.user.update({ where: { id: user.id }, data: { isActive: false, passwordChangedAt: new Date() } }) }
    if (input.mode === "DELETE") {
      const kinds = await agentHistory(tx, organizationId, agentId)
      const calendar = await tx.mtmWorkCalendarDay.count({ where: { organizationId, agentId, source: { in: HISTORY_CALENDAR_SOURCES } } })
      // Employment history lives outside the Prisma models agentHistory reads.
      const employment = await history(tx, organizationId, [agentId])
      if (kinds.length || calendar || employment.length) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_HAS_HISTORY", 409)
      await closeLogin()
      await tx.mtmAgent.delete({ where: { organizationId, id: agentId } })
      await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId: null, entity: "agent", entityId: agentId,
        action: "MTM_ATTENDANCE_EMPLOYEE_DELETED", metadataKind: "mtm_attendance_employment", oldData: { name: card.name, userId: card.userId } } })
      return { userId: user?.id ?? null, closed: Boolean(user?.isActive), name: card.name }
    }
    // Dismissal: the last working day is today or before — a future one waits in the history form.
    if (input.lastDay > currentDateKey(new Date(), timezone)) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_DATE_INVALID", 400)
    const previous = await history(tx, organizationId, [agentId])
    if (previous.at(-1)?.kind !== "TERMINATION") {
      if (!previous.length) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_HIRE_REQUIRED", 409)
      const event = await appendEvent(tx, actor, agentId, "TERMINATION", input.lastDay, timezone)
      await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId, entity: "workforce_employment_event", entityId: event.id,
        action: "MTM_ATTENDANCE_EMPLOYMENT_RECORDED", metadataKind: "mtm_attendance_employment", newData: { reason: input.reason, date: input.lastDay, kind: "TERMINATION", eventId: event.id, timezone } } })
    }
    await closeLogin()
    await tx.mtmAgent.update({ where: { organizationId, id: agentId }, data: { status: "INACTIVE" } })
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId, entity: "agent", entityId: agentId,
      action: "MTM_ATTENDANCE_EMPLOYEE_DISMISSED", metadataKind: "mtm_attendance_employee_card", oldData: { status: card.status }, newData: { status: "INACTIVE", lastDay: input.lastDay, reason: input.reason } } })
    return { userId: user?.id ?? null, closed: Boolean(user?.isActive), name: card.name }
  }, { timeout: 15_000 }).catch((error: unknown) => {
    // The database refused the delete: a row no check here knows still points at
    // the person, or an append-only table would lose a fact. That is history —
    // and never the constraint's name on HR's screen. Everything rolled back.
    if ((error instanceof Prisma.PrismaClientKnownRequestError && ["P2003", "P2014"].includes(error.code))
      || (error instanceof Error && /foreign key constraint|is immutable|cannot be deleted|IMMUTABLE/i.test(error.message))) {
      throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_HAS_HISTORY", 409)
    }
    throw error
  })
  if (result.userId && result.closed) await logAudit(organizationId, "user_updated", "user", result.userId, result.name, {
    userId: actor.userId, oldValue: { isActive: true }, newValue: { isActive: false, source: "personnel", mode: input.mode } })
  return { agentId, eventId: agentId, idempotent: false, mode: input.mode }
}
