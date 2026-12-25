/**
 * «Hər bazar ertəsi e-poçtla göndər»: on Monday morning the people chosen get the report of the week that ended. Off until
 * somebody who runs the section switches it on. The week, the hour and who is due are the rules of the weekly report on
 * calls (lib/call-quality/weekly-report.ts): Monday from nine to one by the organization's clock.
 *
 * One person gets one letter for a week: their row in the bell is written first, under a key of the week, and of two
 * passes only the one that wrote it mails. A letter the mail refused is not tried again — the row opens the same report.
 */
import type { Locale } from "@/i18n/routing"
import { mergeWeeklyReportInput, nextReportDay, readWeeklyReportSettings, reportIsDue, reportWeek, type WeeklyReportSettings } from "@/lib/call-quality/weekly-report"
import { isManagerOrAbove } from "@/lib/constants"
import { sendEmail } from "@/lib/email"
import { createNotification, deliverNotificationPush } from "@/lib/notifications"
import { socialWeeklyReportNotice } from "@/lib/notifications/crm-notice-text"
import { orgFieldsHaveModule } from "@/lib/org-module-check"
import { checkPermission, type Role } from "@/lib/permissions"
import { logAudit, prisma } from "@/lib/prisma"
import { loadOrganizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { userOpensModule } from "@/lib/user-module-access"
import { reportLetter } from "./letter"
import { POSTS_ON_SCREEN, periodText } from "./model"
import { loadReport } from "./store"
import { localeOf, reportWords } from "./words"

export const SOCIAL_REPORT_ENTITY = "social_report"
export const SOCIAL_REPORT_KIND = "social.weekly_report"

const zoneOf = (settings: unknown) => organizationTimezone(settings) ?? "Asia/Baku"
/** `Organization.settings.socialWeeklyReport`, read by the rules of the report on calls. */
const settingsOf = (settings: unknown): WeeklyReportSettings => readWeeklyReportSettings({ callQuality: { weeklyReport: (settings as Record<string, unknown> | null)?.socialWeeklyReport } })

interface Person { id: string; name: string | null; email: string; role: string; preferredLanguage: string | null }

/** Whoever can open the section; a reviewer from outside gets no letters. */
async function readers(organizationId: string): Promise<Person[]> {
  const people: Array<Omit<Person, "email"> & { email: string | null; hiddenModules: string[] }> = await prisma.user.findMany({
    where: { organizationId, isActive: true, platformSupport: false, role: { not: "reviewer" } },
    select: { id: true, name: true, email: true, role: true, hiddenModules: true, preferredLanguage: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  })
  return people.filter((person): person is typeof person & { email: string } => Boolean(person.email) && checkPermission(person.role as Role, "social", "read") && userOpensModule(person, "social"))
}

/** Those chosen; nobody chosen, or none of them left — the managers and administrators. */
function recipients(settings: WeeklyReportSettings, people: readonly Person[]): Person[] {
  const chosen = people.filter((person) => settings.people.includes(person.id))
  return chosen.length ? chosen : people.filter((person) => isManagerOrAbove(person.role))
}

const stored = async (organizationId: string): Promise<unknown> => ((await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })) as { settings: unknown } | null)?.settings ?? {}

export interface ReportMail {
  enabled: boolean
  chosen: string[]
  people: Array<{ id: string; name: string }>
  /** Who the next letter goes to as the setting stands. */
  gets: string[]
  /** «YYYY-MM-DD». */
  nextDay: string
}

export async function readReportMail(organizationId: string, now = new Date()): Promise<ReportMail> {
  const [organization, people] = await Promise.all([stored(organizationId), readers(organizationId)])
  const settings = settingsOf(organization)
  return {
    enabled: settings.enabled,
    chosen: settings.people.filter((id) => people.some((person) => person.id === id)),
    people: people.map((person) => ({ id: person.id, name: person.name?.trim() || person.email })),
    gets: recipients(settings, people).map((person) => person.id),
    nextDay: nextReportDay(now, zoneOf(organization)),
  }
}

export async function saveReportMail(organizationId: string, userId: string, body: unknown, now = new Date()): Promise<"ok" | "invalid" | "person_unknown"> {
  const before = settingsOf(await stored(organizationId))
  const next = mergeWeeklyReportInput(before, body, now)
  if (!next) return "invalid"
  if (Array.isArray((body as { people?: unknown }).people)) {
    const known = new Set((await readers(organizationId)).map((person) => person.id))
    if (next.people.some((id) => !known.has(id))) return "person_unknown"
  }
  await prisma.$executeRaw`
    UPDATE "organizations" SET "settings" = jsonb_set(COALESCE("settings", '{}'::jsonb), '{socialWeeklyReport}', ${JSON.stringify(next)}::jsonb, true)
     WHERE "id" = ${organizationId}`
  await logAudit(organizationId, "update", "organization", organizationId, "social monitoring: weekly report", { oldValue: before, newValue: next, userId })
  return "ok"
}

const weekReport = (organizationId: string, last: string, now: Date) => loadReport(organizationId, { brand: null, days: 7, to: last, posts: POSTS_ON_SCREEN }, { mayLegal: false }, now)

/** «Mənə göndər»: the letter of the last whole week, to the person who pressed and to nobody else. */
export async function mailReportToMe(organizationId: string, userId: string, locale: Locale, now = new Date()): Promise<{ sentTo: string } | "nothing" | "mail_failed"> {
  const me: { email: string | null } | null = await prisma.user.findFirst({ where: { id: userId, organizationId, isActive: true }, select: { email: true } })
  if (!me?.email) return "mail_failed"
  const week = reportWeek(now, zoneOf(await stored(organizationId)), 1)
  const found = await weekReport(organizationId, week.last, now)
  if (!found?.report.total) return "nothing"
  const sent = await sendEmail({ to: me.email, organizationId, transactional: true, ...reportLetter(found.report, await reportWords(locale), null) })
  return sent.success ? { sentTo: me.email } : "mail_failed"
}

export interface SocialReportRun { told: number; mailFailed: number; failed: number }

export async function runSocialReports(now: Date): Promise<SocialReportRun> {
  const run: SocialReportRun = { told: 0, mailFailed: 0, failed: 0 }
  const organizations: Array<{ id: string; settings: unknown; plan: string | null; addons: unknown; features: unknown; modules: unknown }> = await prisma.organization.findMany({
    where: { isActive: true, settings: { path: ["socialWeeklyReport", "enabled"], equals: true } },
    select: { id: true, settings: true, plan: true, addons: true, features: true, modules: true },
  })
  for (const organization of organizations) {
    const zone = zoneOf(organization.settings), settings = settingsOf(organization.settings)
    if (!reportIsDue(settings, now, zone) || !orgFieldsHaveModule(organization, "social")) continue
    try { await send(organization.id, settings, reportWeek(now, zone, 1).last, now, run) } catch (error) {
      run.failed += 1
      console.error("[social-report] not sent", error instanceof Error ? error.name : typeof error)
    }
  }
  return run
}

async function send(organizationId: string, settings: WeeklyReportSettings, last: string, now: Date, run: SocialReportRun): Promise<void> {
  const people = recipients(settings, await readers(organizationId))
  // The pass comes every ten minutes and a week is several reads: first, who is still to be told.
  const told: Array<{ userId: string }> = await prisma.notification.findMany({ where: { organizationId, entityType: SOCIAL_REPORT_ENTITY, entityId: last, userId: { in: people.map((person) => person.id) } }, select: { userId: true } })
  const waiting = people.filter((person) => !told.some((row) => row.userId === person.id))
  if (!waiting.length) return
  const report = (await weekReport(organizationId, last, now))?.report
  if (!report?.total) return
  const common = await loadOrganizationLocale(organizationId)
  const letters = new Map<Locale, ReturnType<typeof reportLetter>>()
  for (const person of waiting) {
    const locale = localeOf(person.preferredLanguage, common)
    if (!letters.has(locale)) letters.set(locale, reportLetter(report, await reportWords(locale), null))
    const text = socialWeeklyReportNotice({ period: periodText(report), total: report.total, bad: report.tones.bad })(locale)
    const about = { organizationId, userId: person.id, ...text, entityType: SOCIAL_REPORT_ENTITY, entityId: last, kind: SOCIAL_REPORT_KIND }
    const row = await createNotification({ ...about, type: "info", idempotencyKey: `social-report:v1:${last}`, client: prisma })
    if (!row || !("createdNow" in row) || row.createdNow !== true) continue
    run.told += 1
    const sent = await sendEmail({ to: person.email, organizationId, transactional: true, ...letters.get(locale)! })
    if (!sent.success) run.mailFailed += 1
    await deliverNotificationPush({ ...about, notificationId: row.id })
  }
}
