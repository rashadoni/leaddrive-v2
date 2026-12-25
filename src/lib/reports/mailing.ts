/**
 * Saved reports by mail (owner 2026-12-25: «включу рассылку» — «Исправь»). The builder offered a schedule from its first
 * day, and nothing ever sent it: the job stood in no crontab, and it could not have read what the screen saved.
 *
 * - The file is made with the rights, as they are today, of whoever saved the report last (run-report). They left, or
 *   the section was closed to them — nothing goes, and the report says why (`scheduleProblem`).
 * - Mornings from eight by the organization's clock, once a period. The period is claimed before anything is sent, so two
 *   passes at once mail one file; what could not be sent is not tried again until the next period.
 * - Rides `/api/cron/commitment-escalation` after its answer, under a lease of its own; no crontab line.
 */
import { randomUUID } from "node:crypto"
import { unlink, writeFile } from "node:fs/promises"
import { locales, type Locale } from "@/i18n/routing"
import { getOrgModuleContext, moduleAccessDenial } from "@/lib/api-auth"
import { withJobLease } from "@/lib/cron/job-lease"
import { customerPhonePrivacyEnabled } from "@/lib/customer-phone-privacy"
import { reportingZone } from "@/lib/crm-metrics"
import { APP_URL } from "@/lib/domains"
import { sendEmail } from "@/lib/email"
import { crmAuthority } from "@/lib/mcp/person"
import { isAdmin, type Role } from "@/lib/permissions"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { rememberRoleAccess } from "@/lib/role-access-server"
import { REVIEWER_ROLE } from "@/lib/reviewer-grant"
import { zoneDay } from "@/lib/sequence-touch-digest"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { readTrialState, trialEnded } from "@/lib/trial/trial"
import { effectiveHiddenModules } from "@/lib/user-module-access"
import { ReportError } from "./fields"
import { builderWords, reportWorkbook } from "./report-file"
import { REPORT_FILE_ROWS, runReport, type ReportReader } from "./run-report"
import { SCHEDULES, storedDefinition, type SavedReportRow, type Schedule } from "./saved-reports"

export const MAIL_HOUR = 8
const MAIL_LAST_HOUR = 12

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** The same day of the next month; its last day when the month is shorter. */
function nextMonth(day: string): string {
  const [year, month, date] = day.split("-").map(Number)
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(date, last))).toISOString().slice(0, 10)
}

export function letterIsDue(schedule: Schedule, startedAt: Date, lastRunAt: Date | null, now: Date, zone: string): boolean {
  const today = zoneDay(now, zone)
  if (today.hour < MAIL_HOUR || today.hour >= MAIL_LAST_HOUR) return false
  if (!lastRunAt || lastRunAt < startedAt) {
    // The first letter: this morning when the schedule was there before eight, tomorrow's otherwise.
    const started = zoneDay(startedAt, zone)
    return started.day < today.day || started.hour < MAIL_HOUR
  }
  const last = zoneDay(lastRunAt, zone).day
  const next = schedule === "daily" ? addDays(last, 1) : schedule === "weekly" ? addDays(last, 7) : nextMonth(last)
  return today.day >= next
}

interface Organization { id: string; settings: unknown }

/** Whoever saved the report, as the CRM knows them this morning; null — they no longer work in it. */
async function readerOf(organization: Organization, userId: string): Promise<{ reader: ReportReader; locale: Locale } | null> {
  const user: { role: string; hiddenModules: string[]; hiddenChannelConfigIds: string[]; preferredLanguage: string | null } | null = await prisma.user.findFirst({
    where: { id: userId, organizationId: organization.id, isActive: true, platformSupport: false },
    select: { role: true, hiddenModules: true, hiddenChannelConfigIds: true, preferredLanguage: true },
  })
  const authority = user && await crmAuthority(organization.id, userId, user.role)
  if (!user || !authority || authority.role === REVIEWER_ROLE) return null
  const role = (authority.role === "superadmin" ? "admin" : authority.role) as Role
  const locale = (locales as readonly string[]).includes(user.preferredLanguage ?? "") ? user.preferredLanguage as Locale : organizationLocale(organization.settings)
  return { reader: { orgId: organization.id, userId, role, hiddenModules: effectiveHiddenModules(role, user.hiddenModules), hiddenChannelConfigIds: user.hiddenChannelConfigIds }, locale }
}

const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** Null when every letter went, else why not. */
async function mailReport(organization: Organization, report: SavedReportRow, now: Date): Promise<string | null> {
  const person = await readerOf(organization, report.createdBy)
  if (!person) return "OWNER_GONE"
  const { reader, locale } = person
  if (moduleAccessDenial(reader, await getOrgModuleContext(organization.id), "reports", "read")) return "FORBIDDEN"
  // The screen gives such a person no files either (customer-phone-privacy).
  if (customerPhonePrivacyEnabled(organization.settings) && !isAdmin(reader.role)) return "PHONES_HIDDEN"

  const definition = storedDefinition(report)
  const result = await runReport(reader, definition, { limit: REPORT_FILE_ROWS, locale, now })
  const words = await builderWords(locale)
  const path = `/tmp/report-${randomUUID()}.xlsx`
  const title = report.name.replace(/[\r\n]+/g, " ").trim()
  let failed = 0
  try {
    await writeFile(path, await reportWorkbook(definition.entity, result, words), { mode: 0o600 })
    for (const to of report.scheduleEmails) {
      const sent = await sendEmail({
        to,
        organizationId: organization.id,
        transactional: true,
        subject: words("mailSubject", { name: title }),
        html: `<p>${esc(words("mailBody", { name: title, total: result.total }))}</p><p><a href="${esc(`${APP_URL}/reports/builder`)}">${esc(words("mailOpen"))}</a></p>`,
        attachments: [{ filename: `${title.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 100)}.xlsx`, path }],
      })
      if (!sent.success) failed += 1
    }
  } finally {
    await unlink(path).catch(() => {})
  }
  return failed > 0 ? "MAIL_FAILED" : null
}

export interface MailingRun { sent: number; failed: number }

/** Every organization: call it under the RLS bypass. */
export async function runReportMailing(now: Date): Promise<MailingRun> {
  const run: MailingRun = { sent: 0, failed: 0 }
  const reports: Array<SavedReportRow & { organizationId: string }> = await prisma.savedReport.findMany({
    where: { scheduleFreq: { in: [...SCHEDULES] }, scheduleStartedAt: { not: null }, NOT: { scheduleEmails: { isEmpty: true } } },
    orderBy: { id: "asc" },
  })
  if (reports.length === 0) return run
  const organizations: Organization[] = await prisma.organization.findMany({
    where: { id: { in: [...new Set(reports.map((report) => report.organizationId))] }, isActive: true },
    select: { id: true, settings: true },
  })
  const byId = new Map(organizations.map((organization) => [organization.id, organization]))
  for (const report of reports) {
    const organization = byId.get(report.organizationId)
    if (!organization || trialEnded(readTrialState(organization.settings)?.endsAt, now.getTime())) continue
    const zone = reportingZone(null, organizationTimezone(organization.settings))
    if (!letterIsDue(report.scheduleFreq as Schedule, report.scheduleStartedAt!, report.lastRunAt, now, zone)) continue
    await runWithTenant(organization.id, async () => {
      const claimed = await prisma.savedReport.updateMany({
        where: { id: report.id, organizationId: organization.id, lastRunAt: report.lastRunAt, updatedAt: report.updatedAt },
        data: { lastRunAt: now },
      })
      if (claimed.count !== 1) return
      rememberRoleAccess(organization.id, organization.settings)
      let problem: string | null
      try {
        problem = await mailReport(organization, report, now)
      } catch (error) {
        problem = error instanceof ReportError ? error.code : "FAILED"
        if (!(error instanceof ReportError)) console.error("[reports] mailing failed", error instanceof Error ? error.name : typeof error)
      }
      if (problem) run.failed += 1
      else run.sent += 1
      await prisma.savedReport.updateMany({ where: { id: report.id, organizationId: organization.id }, data: { scheduleProblem: problem } })
    })
  }
  return run
}

/** A minute of every ten that no other work of the tick takes. */
export const isReportMailingMinute = (now: Date) => now.getUTCMinutes() % 10 === 0

/** Never throws: it runs after a scheduled route has answered. */
export async function reportMailingTick(now: Date): Promise<void> {
  try {
    const run = await withJobLease({ name: "saved-report-mailing", ttlMs: 10 * 60_000 }, () => runReportMailing(now))
    if (run.status !== "skipped" && run.value.sent + run.value.failed > 0) console.info("[reports] mailing", JSON.stringify(run.value))
  } catch (error) {
    console.error("[reports] mailing run failed", error instanceof Error ? error.name : typeof error)
  }
}
