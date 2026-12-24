/**
 * Days HR must not miss (rules: src/lib/mtm/personnel-deadlines.ts). Read every time from the hire date and the personal
 * file; the table keeps only what the company was told and what HR marked as dealt with.
 *
 * Who: an administrator or HR; HR do not deal with their own. Called inside the tenant's context: FORCE RLS.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { ensureTenantDataKeys } from "@/lib/crypto/tenant-data-keys"
import { isValidTimezone } from "@/lib/timezone"
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"
import { personnelDeadlinesNotice } from "@/lib/notifications/crm-notice-text"
import { ATTENDANCE_FEATURE_SETTING_KEY, readAttendanceFeature } from "@/lib/mtm/attendance-feature"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { attendanceEmployeeManager, readAttendanceHireDates } from "@/lib/mtm/attendance-employee-store"
import { readEmployeeDossierFiles } from "@/lib/mtm/employee-dossier-store"
import { isOwnEmployeeCard } from "@/lib/mtm/employee-documents-store"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { isPersonnelDemoCode } from "@/lib/mtm/personnel-demo-plan"
import { personnelManagerIds } from "@/lib/mtm/personnel-managers"
import { PERSONNEL_DEADLINE_NOTIFICATION_ENTITY, PERSONNEL_DEADLINE_NOTIFICATION_KIND } from "@/lib/mtm/personnel-notices"
import { daysBetween, deadlineNear, deadlineNotice, deadlinesOf, DEADLINE_KINDS, type Deadline, type DeadlineKind } from "@/lib/mtm/personnel-deadlines"

type Tx = Prisma.TransactionClient
/** The day the morning's round was made, so one morning is one round. */
const TOLD_DAY_SETTING_KEY = "personnelDeadlinesToldOn"
const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`)
const dayOf = (value: Date) => value.toISOString().slice(0, 10)
const keyOf = (agentId: string, one: Deadline) => `${agentId}|${one.kind}|${one.dueOn}`

type Card = { id: string; name: string; position: string | null; userId: string | null; externalCode: string | null }
type Mark = { toldAt: Date | null; toldAgainAt: Date | null; closedAt: Date | null }
/** Everybody's days near today with what is known of each. */
async function near(tx: Tx, organizationId: string, timezone: string, today: string, agentId?: string): Promise<Array<{ card: Card; one: Deadline; mark: Mark | null }>> {
  const cards = await tx.mtmAgent.findMany({ where: { organizationId, status: "ACTIVE", ...ATTENDANCE_TRACKED_CARD_WHERE, ...(agentId ? { id: agentId } : {}) }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 5000, select: { id: true, name: true, position: true, userId: true, externalCode: true } }) as Card[]
  const ids = cards.map((card) => card.id)
  if (!ids.length) return []
  const hired = await readAttendanceHireDates(tx, organizationId, ids, timezone), files = await readEmployeeDossierFiles(tx, organizationId, ids)
  // Somebody leaving by a written order: their trial and their contract are decided already.
  const leaving = new Map((await tx.mtmEmploymentExit.findMany({ where: { organizationId, agentId: { in: ids }, cancelledAt: null, appliedAt: null }, select: { agentId: true, lastDay: true } })).map((exit: { agentId: string; lastDay: Date }) => [exit.agentId, dayOf(exit.lastDay)] as const))
  const marks = new Map((await tx.mtmPersonnelDeadline.findMany({ where: { organizationId, agentId: { in: ids } } })).map((row) => [keyOf(row.agentId, { kind: row.kind as DeadlineKind, dueOn: dayOf(row.dueOn) }), row as Mark] as const))
  return cards.flatMap((card) => {
    const file = files.get(card.id), last = leaving.get(card.id)
    return deadlinesOf({ hiredOn: hired.get(card.id) ?? null, contract: file?.contract ?? { term: null, endsOn: null, probationMonths: null }, docExpiresOn: file?.person.docExpiresOn ?? null })
      .filter((one) => deadlineNear(one.dueOn, today) && !(last && last <= one.dueOn)).map((one) => ({ card, one, mark: marks.get(keyOf(card.id, one)) ?? null }))
  })
}

export interface PersonnelDeadlineRow { employee: { id: string; name: string; position: string | null }; kind: DeadlineKind; dueOn: string; /** Days left; negative — passed. */ left: number; own: boolean }
/** What waits for HR, the nearest first; one person's for the card. */
export async function readPersonnelDeadlines(actor: AttendanceReviewer, options: { agentId?: string } = {}, now = new Date()): Promise<{ today: string; deadlines: PersonnelDeadlineRow[] }> {
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), today = currentDateKey(now, access.timezone), rows = await near(tx, actor.organizationId, access.timezone, today, options.agentId)
    return { today, deadlines: rows.filter((row) => !row.mark?.closedAt)
      .map(({ card, one }) => ({ employee: { id: card.id, name: card.name, position: card.position?.trim() || null }, ...one, left: daysBetween(today, one.dueOn), own: isOwnEmployeeCard(access, card, actor) }))
      .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.employee.name.localeCompare(b.employee.name)) }
  }, { timeout: 15_000 })
}

/** Dealt with: nobody is told again. `closed: false` — pressed by mistake. */
export async function closePersonnelDeadline(actor: AttendanceReviewer, raw: unknown, now = new Date()): Promise<{ closed: boolean }> {
  const r = (raw ?? {}) as { agentId?: unknown; kind?: unknown; dueOn?: unknown; closed?: unknown }, kind = DEADLINE_KINDS.find((one) => one === r.kind), organizationId = actor.organizationId, closed = r.closed !== false
  if (typeof r.agentId !== "string" || !r.agentId || r.agentId.length > 191 || !kind || typeof r.dueOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.dueOn)) throw new AttendanceRequestError("MTM_ATTENDANCE_DEADLINE_NOT_FOUND", 404)
  const agentId = r.agentId, dueOn = r.dueOn
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), found = (await near(tx, organizationId, access.timezone, currentDateKey(now, access.timezone), agentId)).find(({ one }) => one.kind === kind && one.dueOn === dueOn)
    // Read anew: the date was changed on the card meanwhile, or the person has left.
    if (!found) throw new AttendanceRequestError("MTM_ATTENDANCE_DEADLINE_NOT_FOUND", 404)
    if (isOwnEmployeeCard(access, found.card, actor)) throw new AttendanceRequestError("MTM_ATTENDANCE_DOCUMENTS_OWN", 403)
    const data = closed ? { closedAt: now, closedBy: actor.userId } : { closedAt: null, closedBy: null }
    const row = await tx.mtmPersonnelDeadline.upsert({ where: { organizationId_agentId_kind_dueOn: { organizationId, agentId, kind, dueOn: dateOf(dueOn) } }, create: { organizationId, agentId, kind, dueOn: dateOf(dueOn), ...data }, update: data, select: { id: true } })
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId, entity: "mtm_personnel_deadline", entityId: row.id, action: closed ? "MTM_ATTENDANCE_DEADLINE_CLOSED" : "MTM_ATTENDANCE_DEADLINE_REOPENED", metadataKind: "mtm_attendance_deadlines", newData: { kind, dueOn } } })
    return { closed }
  })
}

/** The tick: once a morning, from nine to twelve by the company's clock, HR hear what is near — one notice for all of it. */
export async function runPersonnelDeadlines(now = new Date()): Promise<{ organizations: number; told: number }> {
  const rows = await prisma.mtmSetting.findMany({ where: { key: ATTENDANCE_FEATURE_SETTING_KEY, value: { equals: true } }, orderBy: { organizationId: "asc" }, select: { organizationId: true }, take: 2000 }) as Array<{ organizationId: string }>
  let told = 0
  for (const { organizationId } of rows) {
    try {
      told += await tellOrganization(organizationId, now)
    } catch (error) {
      console.error("[personnel deadlines] organization skipped:", error instanceof Error ? error.name : typeof error)
    }
  }
  return { organizations: rows.length, told }
}
async function tellOrganization(organizationId: string, now: Date): Promise<number> {
  return runWithTenant(organizationId, async () => {
    const settings = await prisma.mtmSetting.findMany({ where: { organizationId, key: { in: ["timezone", TOLD_DAY_SETTING_KEY] } }, select: { key: true, value: true } }) as Array<{ key: string; value: unknown }>
    const kept = new Map(settings.map((one) => [one.key, one.value])), zone = kept.get("timezone"), timezone = typeof zone === "string" && isValidTimezone(zone) ? zone : "Asia/Baku"
    const today = currentDateKey(now, timezone), hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" }).format(now))
    if (hour < 9 || hour >= 12 || kept.get(TOLD_DAY_SETTING_KEY) === today || !(await readAttendanceFeature(prisma, organizationId))) return 0
    await ensureTenantDataKeys(organizationId)
    const due = await prisma.$transaction(async (tx: Tx) => {
      // Two rounds at once: the second waits here and finds the day written.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`personnel-deadlines:${organizationId}`}, 0))`
      if ((await tx.mtmSetting.findUnique({ where: { organizationId_key: { organizationId, key: TOLD_DAY_SETTING_KEY } }, select: { value: true } }))?.value === today) return null
      const managers = await personnelManagerIds(tx, organizationId)
      // Nobody to tell: nothing is marked as told.
      if (!managers.length) return null
      // The invented staff of the demonstration company are shown on the page; nobody is woken by them.
      const list = (await near(tx, organizationId, timezone, today))
        .filter(({ card, mark }) => !mark?.closedAt && !isPersonnelDemoCode(card.externalCode)).flatMap(({ card, one, mark }) => {
        const notice = deadlineNotice(one.dueOn, today, { toldAt: mark?.toldAt, toldAgainAt: mark?.toldAgainAt })
        return notice ? [{ card, one, notice }] : []
      }).sort((a, b) => a.one.dueOn.localeCompare(b.one.dueOn))
      for (const { card, one, notice } of list) {
        const data = notice === "first" ? { toldAt: now } : { toldAgainAt: now }
        await tx.mtmPersonnelDeadline.upsert({ where: { organizationId_agentId_kind_dueOn: { organizationId, agentId: card.id, kind: one.kind, dueOn: dateOf(one.dueOn) } }, create: { organizationId, agentId: card.id, kind: one.kind, dueOn: dateOf(one.dueOn), ...data }, update: data })
      }
      await tx.mtmSetting.upsert({ where: { organizationId_key: { organizationId, key: TOLD_DAY_SETTING_KEY } }, create: { organizationId, key: TOLD_DAY_SETTING_KEY, value: today }, update: { value: today } })
      return { managers, list }
    }, { timeout: 30_000 }) as { managers: string[]; list: Array<{ card: Card; one: Deadline }> } | null
    if (!due?.list.length) return 0
    await notifyPeopleInLanguage({
      organizationId, userIds: due.managers, type: "info", text: personnelDeadlinesNotice(due.list.map(({ card, one }) => ({ name: card.name, ...one }))),
      entityType: PERSONNEL_DEADLINE_NOTIFICATION_ENTITY, entityId: today, kind: PERSONNEL_DEADLINE_NOTIFICATION_KIND,
    })
    return due.list.length
  })
}
