/**
 * «Elanlar və ad günləri» — what HR writes and what an employee reads (rules: src/lib/mtm/announcements.ts).
 *
 * HR (an administrator or HR, `attendanceEmployeeManager`) keeps the company's announcements on «Elanlar» of
 * Personnel; every change is a line of the MTM journal in the same transaction. An employee reads the ones for the
 * whole company and for their own department, still shown today, on the kabinet panel and in Time — the same store
 * for both. Birthdays are the day and the month kept beside each sealed file (`mtm_employee_dossiers.birthday`), of
 * the people the company directory lists, unless the company turned them off or the person hid theirs.
 *
 * A push about a new announcement goes after the commit, once, to everyone it is for; a push that did not go out
 * never fails the save.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { attendanceEmployeeManager } from "@/lib/mtm/attendance-employee-store"
import { requireAttendanceSelf, type AttendanceSelf } from "@/lib/mtm/attendance-self-access"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { COLLEAGUE_WHERE } from "@/lib/mtm/kabinet/team"
import { readBirthdaysOfOldFiles } from "@/lib/mtm/employee-dossier-store"
import { MTM_TEAM_MESSAGES_PUSH_CHANNEL, notifyAgents, pushBody } from "@/lib/mtm/push-notify"
import {
  ANNOUNCEMENTS_MAX, ANNOUNCEMENTS_ON_PANEL, ATTENDANCE_BIRTHDAYS_SETTING_KEY, announcementInput, announcementOrder, announcementProblem,
  announcementShownOn, upcomingBirthdays, type AnnouncementProblem, type UpcomingBirthday,
} from "@/lib/mtm/announcements"

type Tx = Prisma.TransactionClient
const AUDIT_KIND = "mtm_attendance_announcements"

/** A form the server may not keep as sent; `problem.field` is the field to show it at. */
export class AnnouncementProblemError extends AttendanceRequestError {
  constructor(public readonly problem: AnnouncementProblem) { super("MTM_ATTENDANCE_ANNOUNCEMENT_INVALID", 400) }
}

export interface AnnouncementRow {
  id: string
  title: string
  body: string
  pinned: boolean
  department: { id: string; name: string } | null
  showUntil: string | null
  publishedAt: string
  updatedAt: string
  author: string | null
  /** A push about it went out. */
  notified: boolean
}

const SELECT = {
  id: true, title: true, body: true, pinned: true, showUntil: true, notifiedAt: true, createdBy: true, createdAt: true, updatedAt: true,
  department: { select: { id: true, name: true } },
} as const
type Row = {
  id: string; title: string; body: string; pinned: boolean; showUntil: Date | null; notifiedAt: Date | null; createdBy: string | null
  createdAt: Date; updatedAt: Date; department: { id: string; name: string } | null
}
const dayOf = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null)

async function rowsWithAuthors(tx: Tx, organizationId: string, rows: Row[]): Promise<AnnouncementRow[]> {
  const ids = [...new Set(rows.map((row) => row.createdBy).filter((one): one is string => Boolean(one)))]
  const users = ids.length ? await tx.user.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, name: true } }) : []
  const names = new Map(users.map((user) => [user.id, user.name ?? ""]))
  return announcementOrder(rows.map((row) => ({
    id: row.id, title: row.title, body: row.body, pinned: row.pinned, department: row.department,
    showUntil: dayOf(row.showUntil), publishedAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    author: row.createdBy ? names.get(row.createdBy) || null : null, notified: row.notifiedAt !== null,
  })))
}

async function birthdaysShown(tx: Tx, organizationId: string): Promise<boolean> {
  const row = await tx.mtmSetting.findUnique({ where: { organizationId_key: { organizationId, key: ATTENDANCE_BIRTHDAYS_SETTING_KEY } }, select: { value: true } })
  return row?.value !== false
}

/** The birthdays the company directory shows, from `today`: the person's own included unless they hid it. */
async function companyBirthdays(tx: Tx, organizationId: string, today: string, meId: string | null, days?: number): Promise<UpcomingBirthday[]> {
  await readBirthdaysOfOldFiles(tx, organizationId)
  const rows = await tx.mtmEmployeeDossier.findMany({
    where: { organizationId, birthday: { not: null }, birthdayHidden: false, agent: COLLEAGUE_WHERE(organizationId) },
    select: { agentId: true, birthday: true, agent: { select: { name: true, position: true, department: { select: { name: true } } } } },
    take: 5000,
  })
  return upcomingBirthdays(rows.map((row) => ({
    agentId: row.agentId, name: row.agent.name, position: row.agent.position ?? null, department: row.agent.department?.name ?? null, birthday: row.birthday as string,
  })), today, meId, days)
}

// ── HR ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface AnnouncementsPage {
  today: string
  announcements: AnnouncementRow[]
  departments: Array<{ id: string; name: string }>
  birthdaysShown: boolean
  /** The next month of birthdays, for HR to see who comes — whatever the switch says. */
  birthdays: UpcomingBirthday[]
  max: number
}

export async function readAnnouncementsPage(actor: AttendanceReviewer, now = new Date()): Promise<AnnouncementsPage> {
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), organizationId = actor.organizationId
    const today = currentDateKey(now, access.timezone)
    const rows = await tx.mtmAnnouncement.findMany({ where: { organizationId }, select: SELECT, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: ANNOUNCEMENTS_MAX })
    const departments = await tx.mtmDepartment.findMany({ where: { organizationId }, select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 500 })
    return {
      today, max: ANNOUNCEMENTS_MAX,
      announcements: await rowsWithAuthors(tx, organizationId, rows as Row[]),
      departments,
      birthdaysShown: await birthdaysShown(tx, organizationId),
      birthdays: await companyBirthdays(tx, organizationId, today, null, 31),
    }
  }, { timeout: 15_000 })
}

/** Keep a new announcement (`id` null) or the one the form changed, in place of the version it was read at. */
export async function saveAnnouncement(actor: AttendanceReviewer, id: string | null, raw: unknown, now = new Date(),
  deps: { notify?: typeof notifyAgents } = {}): Promise<AnnouncementRow> {
  const parsed = announcementInput.safeParse(raw)
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0]
    throw new AnnouncementProblemError({ field: field === "body" || field === "showUntil" || field === "departmentId" ? field : "title", problem: "INVALID" })
  }
  const input = parsed.data, organizationId = actor.organizationId
  const result = await prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor)
    const problem = announcementProblem(input, currentDateKey(now, access.timezone))
    if (problem) throw new AnnouncementProblemError(problem)
    if (input.departmentId && !(await tx.mtmDepartment.findFirst({ where: { organizationId, id: input.departmentId }, select: { id: true } }))) {
      throw new AnnouncementProblemError({ field: "departmentId", problem: "INVALID" })
    }
    const data = {
      title: input.title, body: input.body, pinned: input.pinned, departmentId: input.departmentId,
      showUntil: input.showUntil ? new Date(`${input.showUntil}T00:00:00.000Z`) : null, updatedBy: actor.userId,
    }
    let saved: Row
    if (id === null) {
      if (await tx.mtmAnnouncement.count({ where: { organizationId } }) >= ANNOUNCEMENTS_MAX) throw new AttendanceRequestError("MTM_ATTENDANCE_ANNOUNCEMENTS_FULL", 409)
      saved = await tx.mtmAnnouncement.create({ data: { organizationId, ...data, createdBy: actor.userId }, select: SELECT }) as Row
    } else {
      const kept = await tx.mtmAnnouncement.findFirst({ where: { organizationId, id }, select: { updatedAt: true } })
      if (!kept) throw new AttendanceRequestError("MTM_ATTENDANCE_ANNOUNCEMENT_NOT_FOUND", 404)
      if (input.expectedUpdatedAt && kept.updatedAt.toISOString() !== input.expectedUpdatedAt) throw new AttendanceRequestError("MTM_ATTENDANCE_ANNOUNCEMENT_STALE", 409)
      const changed = await tx.mtmAnnouncement.updateMany({ where: { organizationId, id, updatedAt: kept.updatedAt }, data })
      if (changed.count !== 1) throw new AttendanceRequestError("MTM_ATTENDANCE_ANNOUNCEMENT_STALE", 409)
      saved = await tx.mtmAnnouncement.findFirstOrThrow({ where: { organizationId, id }, select: SELECT }) as Row
    }
    // A push goes once, about an announcement not yet told; the column is taken here, before the push.
    const tell = input.notify && saved.notifiedAt === null
    if (tell) {
      await tx.mtmAnnouncement.updateMany({ where: { organizationId, id: saved.id, notifiedAt: null }, data: { notifiedAt: now } })
      saved = { ...saved, notifiedAt: now }
    }
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, entity: "mtm_announcement", entityId: saved.id,
      action: id === null ? "MTM_ATTENDANCE_ANNOUNCEMENT_PUBLISHED" : "MTM_ATTENDANCE_ANNOUNCEMENT_CHANGED", metadataKind: AUDIT_KIND,
      newData: { pinned: saved.pinned, departmentId: saved.department?.id ?? null, showUntil: dayOf(saved.showUntil), notified: tell } } })
    const [row] = await rowsWithAuthors(tx, organizationId, [saved])
    return { row, tell, departmentId: saved.department?.id ?? null }
  }, { timeout: 15_000 })
  if (result.tell) {
    await pushAnnouncement({ organizationId, departmentId: result.departmentId, title: result.row.title, id: result.row.id }, deps.notify)
      .catch((error: unknown) => console.error("[mtm/announcements] push:", error instanceof Error ? error.message : typeof error))
  }
  return result.row
}

export async function deleteAnnouncement(actor: AttendanceReviewer, id: string): Promise<void> {
  await prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    const gone = await tx.mtmAnnouncement.deleteMany({ where: { organizationId: actor.organizationId, id } })
    if (gone.count !== 1) throw new AttendanceRequestError("MTM_ATTENDANCE_ANNOUNCEMENT_NOT_FOUND", 404)
    await tx.mtmAuditLog.create({ data: { organizationId: actor.organizationId, actorUserId: actor.userId, entity: "mtm_announcement", entityId: id,
      action: "MTM_ATTENDANCE_ANNOUNCEMENT_DELETED", metadataKind: AUDIT_KIND, newData: {} } })
  })
}

const PUSH_TITLE = { az: "Yeni elan", ru: "Новое объявление", en: "New announcement" } as const

/** Everyone it is for, on their Time — in the language each chose; nothing but the title, as on a locked screen. */
async function pushAnnouncement(input: { organizationId: string; departmentId: string | null; title: string; id: string }, notify = notifyAgents) {
  const cards = await prisma.mtmAgent.findMany({
    where: { ...COLLEAGUE_WHERE(input.organizationId), ...(input.departmentId ? { departmentId: input.departmentId } : {}) },
    select: { id: true, appLanguage: true }, take: 5000,
  }) as Array<{ id: string; appLanguage: string | null }>
  const byLanguage = new Map<keyof typeof PUSH_TITLE, string[]>()
  for (const card of cards) {
    const language = card.appLanguage === "ru" || card.appLanguage === "en" ? card.appLanguage : "az"
    byLanguage.set(language, [...(byLanguage.get(language) ?? []), card.id])
  }
  for (const [language, agentIds] of byLanguage) {
    await notify({ client: prisma, organizationId: input.organizationId, agentIds, title: PUSH_TITLE[language], body: pushBody(input.title),
      data: { target: "OwnKabinet", channel: MTM_TEAM_MESSAGES_PUSH_CHANNEL, announcementId: input.id }, channelId: MTM_TEAM_MESSAGES_PUSH_CHANNEL })
  }
}

// ── The employee: kabinet and Time ──────────────────────────────────────────────────────────────────────────

export interface CompanyNews {
  today: string
  announcements: AnnouncementRow[]
  /** How many there are in all; the panel shows the first few. */
  total: number
  birthdaysShown: boolean
  birthdays: UpcomingBirthday[]
  /** The person's own birthday: whether HR knows it, and whether they hid it from colleagues. */
  myBirthday: { known: boolean; hidden: boolean }
}

/** The announcements for this person today, and the coming birthdays; `all` — every announcement, not the first few. */
export async function readCompanyNews(self: AttendanceSelf, now = new Date(), options: { all?: boolean } = {}): Promise<CompanyNews> {
  return prisma.$transaction(async (tx: Tx) => {
    const timezone = await requireAttendanceSelf(tx, self), organizationId = self.organizationId
    const today = currentDateKey(now, timezone)
    const me = await tx.mtmAgent.findFirst({ where: { organizationId, id: self.agentId }, select: { departmentId: true } })
    const rows = await tx.mtmAnnouncement.findMany({
      where: { organizationId, OR: [{ departmentId: null }, ...(me?.departmentId ? [{ departmentId: me.departmentId }] : [])] },
      select: SELECT, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: ANNOUNCEMENTS_MAX,
    })
    const shown = (await rowsWithAuthors(tx, organizationId, rows as Row[])).filter((row) => announcementShownOn(row, today))
    const shownBirthdays = await birthdaysShown(tx, organizationId)
    const birthdays = shownBirthdays ? await companyBirthdays(tx, organizationId, today, self.agentId) : []
    if (!shownBirthdays) await readBirthdaysOfOldFiles(tx, organizationId)
    const own = await tx.mtmEmployeeDossier.findFirst({ where: { organizationId, agentId: self.agentId }, select: { birthday: true, birthdayHidden: true } })
    return {
      today,
      announcements: options.all ? shown : shown.slice(0, ANNOUNCEMENTS_ON_PANEL),
      total: shown.length,
      birthdaysShown: shownBirthdays,
      birthdays,
      myBirthday: { known: Boolean(own?.birthday), hidden: own?.birthdayHidden ?? false },
    }
  }, { timeout: 15_000 })
}

/** The person hides their birthday from colleagues, or shows it again; HR still sees it in the file. */
export async function setOwnBirthdayHidden(self: AttendanceSelf, hidden: boolean): Promise<{ hidden: boolean }> {
  return prisma.$transaction(async (tx: Tx) => {
    await requireAttendanceSelf(tx, self)
    const changed = await tx.$executeRaw`UPDATE "mtm_employee_dossiers" SET "birthdayHidden" = ${hidden}
      WHERE "organizationId" = ${self.organizationId} AND "agentId" = ${self.agentId}`
    if (changed !== 1) throw new AttendanceRequestError("MTM_ATTENDANCE_BIRTHDAY_UNKNOWN", 409)
    await tx.mtmAuditLog.create({ data: { organizationId: self.organizationId, agentId: self.agentId, entity: "mtm_employee_dossier", entityId: self.agentId,
      action: hidden ? "MTM_ATTENDANCE_BIRTHDAY_HIDDEN" : "MTM_ATTENDANCE_BIRTHDAY_SHOWN", metadataKind: AUDIT_KIND, newData: { hidden } } })
    return { hidden }
  })
}
