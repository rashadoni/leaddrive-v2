/**
 * The weekly report on calls: counting a week, and sending it on Monday (rules — weekly-report.ts).
 *
 * The numbers are the screen's: the tiles by `countSignalTiles`, the operators by `readPersonCalls` + `peopleTable`.
 *
 * One person gets one letter for one week. What says so is their row in the bell, written under a key of the week
 * before anything leaves: of two passes at once one writes it, and only that one mails. A letter the mail refused is
 * not tried again — the row stays, and it opens the same report on the screen.
 *
 * Rides `/api/cron/commitment-escalation` after its answer, under a lease of its own (`weeklyReportTick`).
 */
import type { Prisma } from "@prisma/client"
import { locales, type Locale } from "@/i18n/routing"
import { isManagerOrAbove } from "@/lib/constants"
import { withJobLease } from "@/lib/cron/job-lease"
import { sendEmail } from "@/lib/email"
import { createNotification, deliverNotificationPush } from "@/lib/notifications"
import { callsWeeklyReportNotice } from "@/lib/notifications/crm-notice-text"
import { orgFieldsHaveModule } from "@/lib/org-module-check"
import { logAudit, prisma } from "@/lib/prisma"
import { loadOrganizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { userOpensModule } from "@/lib/user-module-access"
import { mayManageChecklist, readPersonCalls } from "./checklist-store"
import { AI_OPERATOR, UNKNOWN_OPERATOR, peopleTable } from "./people"
import { notDemoCall, speakerLabelledCall } from "./run"
import { countSignalTiles, signalRank, type BoardTiles, type Reader } from "./store"
import { ATTENTION_SEVERITIES, isSignalKind, type SignalSeverity } from "./types"
import {
  REPORT_CALLS_SHOWN, mergeWeeklyReportInput, nextReportDay, readWeeklyReportSettings, reportIsDue, reportIsEmpty, reportRecipients, reportWeek,
  type ReportCall, type ReportWeek, type WeeklyReport, type WeeklyReportSettings,
} from "./weekly-report"
import { reportWords, weekText, weeklyReportLetter } from "./weekly-report-letter"

export const CALL_REPORT_ENTITY = "call_quality_report"
export const CALL_REPORT_KIND = "call_quality.weekly_report"
/** Most of the platform's organizations work in Baku, and no zone is set on the production host. */
const DEFAULT_ZONE = "Asia/Baku"

const zoneOf = (settings: unknown) => organizationTimezone(settings) ?? DEFAULT_ZONE

interface SignalRow { callLogId: string; kind: string; area: string; severity: string; status: string }

const inWeek = (organizationId: string, week: ReportWeek): Prisma.CallLogWhereInput => ({ organizationId, createdAt: { gte: week.from, lt: week.to } })

async function weekTiles(organizationId: string, week: ReportWeek): Promise<{ tiles: BoardTiles; signals: SignalRow[] }> {
  const readableWhere: Prisma.CallLogWhereInput = { ...inWeek(organizationId, week), AND: [speakerLabelledCall, notDemoCall] }
  const [readable, analysed, signals]: [number, number, SignalRow[]] = await Promise.all([
    prisma.callLog.count({ where: readableWhere }),
    prisma.callQuality.count({ where: { organizationId, status: { in: ["analysed", "not_enough"] }, call: readableWhere } }),
    prisma.callQualitySignal.findMany({
      where: { organizationId, call: { ...inWeek(organizationId, week), AND: [notDemoCall] } },
      select: { callLogId: true, kind: true, area: true, severity: true, status: true },
    }),
  ])
  return { tiles: { readable, analysed, ...countSignalTiles(signals) }, signals }
}

/** `back` — which week, as `reportWeek` counts them. */
export async function buildWeeklyReport(organizationId: string, zone: string, now: Date, back: number): Promise<WeeklyReport> {
  const week = reportWeek(now, zone, back)
  const during: Prisma.CallLogWhereInput = { ...inWeek(organizationId, week), AND: [notDemoCall] }
  const [own, earlier, people, endings]: [
    Awaited<ReturnType<typeof weekTiles>>, Awaited<ReturnType<typeof weekTiles>>, Awaited<ReturnType<typeof readPersonCalls>>,
    Array<{ moodEnd: number | null; _count: { _all: number } }>,
  ] = await Promise.all([
    weekTiles(organizationId, week),
    weekTiles(organizationId, reportWeek(now, zone, back + 1)),
    readPersonCalls(organizationId, during),
    prisma.callQuality.groupBy({ by: ["moodEnd"], where: { organizationId, status: "analysed", call: during }, _count: { _all: true } }),
  ])

  // The calls to open: those nobody has decided on yet, the most serious first — the order of the screen's queue.
  const worst = new Map<string, { kind: ReportCall["kind"]; severity: SignalSeverity; rank: number }>()
  for (const row of own.signals) {
    const severity = row.severity as SignalSeverity
    if (row.status !== "open" || !isSignalKind(row.kind) || !ATTENTION_SEVERITIES.includes(severity)) continue
    const rank = signalRank({ kind: row.kind, severity })
    const known = worst.get(row.callLogId)
    if (!known || rank < known.rank) worst.set(row.callLogId, { kind: row.kind, severity, rank })
  }
  const rows: Array<{ id: string; createdAt: Date; userId: string | null; callMode: string }> = worst.size === 0 ? [] : await prisma.callLog.findMany({
    where: { organizationId, id: { in: [...worst.keys()] } },
    select: { id: true, createdAt: true, userId: true, callMode: true },
  })
  const chosen = rows
    .sort((a, b) => worst.get(a.id)!.rank - worst.get(b.id)!.rank || b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, REPORT_CALLS_SHOWN)

  const table = peopleTable(people.calls)
  // The same table with everybody as one operator: what the whole team does nearly always, and what it leaves out.
  const together = peopleTable(people.calls.map((call) => ({ ...call, operator: "team" }))).cards.team

  const named = [...new Set([...table.rows.map((row) => row.key), ...chosen.map((call) => call.userId ?? "")])].filter((id) => id && id !== AI_OPERATOR && id !== UNKNOWN_OPERATOR)
  const users: Array<{ id: string; name: string | null }> = named.length === 0 ? [] : await prisma.user.findMany({ where: { organizationId, id: { in: named } }, select: { id: true, name: true } })
  const nameOf = new Map(users.map((user) => [user.id, user.name]))
  const ended = (test: (mood: number) => boolean) => endings.reduce((sum, row) => sum + (row.moodEnd !== null && test(row.moodEnd) ? row._count._all : 0), 0)

  return {
    week, zone,
    tiles: own.tiles,
    before: earlier.tiles.analysed > 0 ? earlier.tiles : null,
    moods: { pleased: ended((mood) => mood > 0), neutral: ended((mood) => mood === 0), upset: ended((mood) => mood < 0) },
    calls: chosen.map((call) => {
      const signal = worst.get(call.id)!
      return { id: call.id, at: call.createdAt, ai: call.callMode === "ai", operator: call.userId ? nameOf.get(call.userId) ?? null : null, kind: signal.kind, urgent: signal.severity === "critical" }
    }),
    operators: table.rows.map((row) => ({ ...row, name: nameOf.get(row.key) ?? null })),
    team: table.team,
    strengths: together?.strengths ?? [],
    workOn: together?.workOn ?? [],
  }
}

/* ── Who may get it ── */

interface ReportPerson { id: string; name: string | null; email: string; role: string; hiddenModules: string[]; preferredLanguage: string | null }

/** The letter holds everybody's marks, so it goes only to those who see everybody's calls in the section. */
async function eligiblePeople(organizationId: string): Promise<ReportPerson[]> {
  const people: Array<Omit<ReportPerson, "email"> & { email: string | null }> = await prisma.user.findMany({
    where: { organizationId, isActive: true, platformSupport: false },
    select: { id: true, name: true, email: true, role: true, hiddenModules: true, preferredLanguage: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  })
  return people.filter((person): person is ReportPerson => Boolean(person.email) && isManagerOrAbove(person.role) && userOpensModule(person, "voip"))
}

const languageOf = (person: { preferredLanguage: string | null } | undefined, organization: Locale): Locale =>
  (locales as readonly string[]).includes(person?.preferredLanguage ?? "") ? (person!.preferredLanguage as Locale) : organization

/* ── The screen ── */

export interface WeeklyReportPage {
  settings: WeeklyReportSettings
  people: Array<{ id: string; name: string; email: string }>
  /** Who the next letter goes to, by the setting as it stands. */
  recipients: string[]
  /** The day of the next letter, YYYY-MM-DD. */
  nextDay: string
  /** The last whole week, or this week so far when that one had no calls; null — no calls in either. */
  preview: { period: string; current: boolean; html: string } | null
}

async function storedSettings(organizationId: string): Promise<unknown> {
  const organization: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })
  return organization?.settings ?? {}
}

async function latestReport(organizationId: string, zone: string, now: Date): Promise<{ report: WeeklyReport; current: boolean } | null> {
  const last = await buildWeeklyReport(organizationId, zone, now, 1)
  if (!reportIsEmpty(last)) return { report: last, current: false }
  const current = await buildWeeklyReport(organizationId, zone, now, 0)
  return reportIsEmpty(current) ? null : { report: current, current: true }
}

/** `locale` — the screen's language: the preview is read by whoever has it open. Null for a reader who is not told. */
export async function readWeeklyReportPage(input: Reader & { locale: Locale; now?: Date }): Promise<WeeklyReportPage | null> {
  if (!mayManageChecklist(input.role)) return null
  const now = input.now ?? new Date()
  const stored = await storedSettings(input.organizationId)
  const zone = zoneOf(stored)
  const settings = readWeeklyReportSettings(stored)
  const [people, latest, t] = await Promise.all([eligiblePeople(input.organizationId), latestReport(input.organizationId, zone, now), reportWords(input.locale)])
  return {
    settings: { ...settings, people: settings.people.filter((id) => people.some((person) => person.id === id)) },
    people: people.map((person) => ({ id: person.id, name: person.name?.trim() || person.email, email: person.email })),
    recipients: reportRecipients(settings, people).map((person) => person.id),
    nextDay: nextReportDay(now, zone),
    preview: latest ? { period: weekText(latest.report.week), current: latest.current, html: weeklyReportLetter(latest.report, t).html } : null,
  }
}

export async function saveWeeklyReport(input: Reader & { body: unknown; now?: Date }): Promise<"ok" | "forbidden" | "invalid" | "person_unknown"> {
  if (!mayManageChecklist(input.role)) return "forbidden"
  const before = readWeeklyReportSettings(await storedSettings(input.organizationId))
  const next = mergeWeeklyReportInput(before, input.body, input.now ?? new Date())
  if (!next) return "invalid"
  const eligible = new Set((await eligiblePeople(input.organizationId)).map((person) => person.id))
  const sent = (input.body as { people?: unknown }).people
  if (Array.isArray(sent) && next.people.some((id) => !eligible.has(id))) return "person_unknown"
  await prisma.$executeRaw`
    UPDATE "organizations"
       SET "settings" = jsonb_set(
             COALESCE("settings", '{}'::jsonb),
             '{callQuality}',
             COALESCE("settings"->'callQuality', '{}'::jsonb) || jsonb_build_object('weeklyReport', ${JSON.stringify(next)}::jsonb),
             true)
     WHERE "id" = ${input.organizationId}`
  logAudit(input.organizationId, "update", "organization", input.organizationId, "call quality: weekly report", {
    oldValue: before, newValue: next, ...(input.userId ? { userId: input.userId } : {}),
  })
  return "ok"
}

/** «Send it to me now»: the letter of the preview, to the person who pressed and to nobody else. */
export async function sendReportToMe(input: Reader & { locale: Locale; now?: Date }): Promise<{ sentTo: string } | "forbidden" | "no_calls" | "mail_failed"> {
  if (!mayManageChecklist(input.role)) return "forbidden"
  const me: { email: string | null } | null = await prisma.user.findFirst({ where: { id: input.userId, organizationId: input.organizationId, isActive: true }, select: { email: true } })
  if (!me?.email) return "mail_failed"
  const latest = await latestReport(input.organizationId, zoneOf(await storedSettings(input.organizationId)), input.now ?? new Date())
  if (!latest) return "no_calls"
  const letter = weeklyReportLetter(latest.report, await reportWords(input.locale))
  const sent = await sendEmail({ to: me.email, organizationId: input.organizationId, transactional: true, ...letter })
  return sent.success ? { sentTo: me.email } : "mail_failed"
}

/* ── Monday ── */

export interface WeeklyReportRun { organizations: number; told: number; mailFailed: number; failed: number }

export async function runWeeklyReports(now: Date): Promise<WeeklyReportRun> {
  const run: WeeklyReportRun = { organizations: 0, told: 0, mailFailed: 0, failed: 0 }
  const organizations: Array<{ id: string; settings: unknown; plan: string | null; addons: unknown; features: unknown; modules: unknown }> = await prisma.organization.findMany({
    where: { isActive: true, settings: { path: ["callQuality", "weeklyReport", "enabled"], equals: true } },
    select: { id: true, settings: true, plan: true, addons: true, features: true, modules: true },
  })
  for (const organization of organizations) {
    const zone = zoneOf(organization.settings)
    const settings = readWeeklyReportSettings(organization.settings)
    if (!reportIsDue(settings, now, zone) || !orgFieldsHaveModule(organization, "voip")) continue
    try {
      await sendForOrganization(organization.id, settings, zone, now, run)
    } catch (error) {
      run.failed += 1
      console.error("[call-quality] weekly report failed", error instanceof Error ? error.name : typeof error)
    }
  }
  return run
}

async function sendForOrganization(organizationId: string, settings: WeeklyReportSettings, zone: string, now: Date, run: WeeklyReportRun) {
  const week = reportWeek(now, zone, 1)
  const recipients = reportRecipients(settings, await eligiblePeople(organizationId))
  // Counting a week costs several reads, and this pass comes again every ten minutes: first, who is still to be told.
  const told: Array<{ userId: string }> = await prisma.notification.findMany({
    where: { organizationId, entityType: CALL_REPORT_ENTITY, entityId: week.first, userId: { in: recipients.map((person) => person.id) } },
    select: { userId: true },
  })
  const waiting = recipients.filter((person) => !told.some((row) => row.userId === person.id))
  if (waiting.length === 0) return
  const report = await buildWeeklyReport(organizationId, zone, now, 1)
  if (reportIsEmpty(report)) return
  run.organizations += 1

  const organizationLocale = await loadOrganizationLocale(organizationId)
  const letters = new Map<Locale, ReturnType<typeof weeklyReportLetter>>()
  for (const person of waiting) {
    const locale = languageOf(person, organizationLocale)
    if (!letters.has(locale)) letters.set(locale, weeklyReportLetter(report, await reportWords(locale)))
    const text = callsWeeklyReportNotice({ period: weekText(week), analysed: report.tiles.analysed, attention: report.tiles.attention })(locale)
    const row = await createNotification({
      organizationId, userId: person.id, type: "info", ...text, entityType: CALL_REPORT_ENTITY, entityId: week.first, kind: CALL_REPORT_KIND,
      idempotencyKey: `call-quality-report:v1:${week.first}`,
      client: prisma,
    })
    if (!row || !("createdNow" in row) || row.createdNow !== true) continue
    run.told += 1
    const sent = await sendEmail({ to: person.email, organizationId, transactional: true, ...letters.get(locale)! })
    if (!sent.success) run.mailFailed += 1
    await deliverNotificationPush({ organizationId, userId: person.id, ...text, entityType: CALL_REPORT_ENTITY, entityId: week.first, kind: CALL_REPORT_KIND, notificationId: row.id })
  }
}

/** A minute of its own in every ten: the call analysis takes 1 and 4 of every five. */
export const isWeeklyReportMinute = (now: Date) => now.getUTCMinutes() % 10 === 5

/** Never throws: it runs after a scheduled route has answered. */
export async function weeklyReportTick(now: Date): Promise<void> {
  try {
    const run = await withJobLease({ name: "call-quality-report", ttlMs: 10 * 60_000 }, () => runWeeklyReports(now))
    if (run.status !== "skipped" && run.value.organizations + run.value.failed > 0) console.info("[call-quality] weekly report", JSON.stringify(run.value))
  } catch (error) {
    console.error("[call-quality] weekly report run failed", error instanceof Error ? error.name : typeof error)
  }
}
