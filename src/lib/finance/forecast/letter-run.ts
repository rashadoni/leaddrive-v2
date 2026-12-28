/**
 * Monday's letter about the money ahead: who gets it, the preview, and sending (the drawing — letter.ts).
 *
 * Off until somebody who writes in Finance switches it on. The setting, the hour and «one person, one letter a week» are
 * those of the weekly report on calls: the row in the bell, written under a key of the week before anything leaves, is
 * what says so; a letter the mail refused is not tried again — the bell opens the same forecast.
 *
 * Rides `/api/cron/commitment-escalation` after its answer, under a lease of its own.
 */
import { locales, type Locale } from "@/i18n/routing"
import { mergeWeeklyReportInput, nextReportDay, reportIsDue, reportRecipients, REPORT_PEOPLE_MAX, type WeeklyReportSettings } from "@/lib/call-quality/weekly-report"
import { withJobLease } from "@/lib/cron/job-lease"
import { sendEmail } from "@/lib/email"
import { createNotification, deliverNotificationPush } from "@/lib/notifications"
import { moneyWeeklyNotice } from "@/lib/notifications/crm-notice-text"
import { orgFieldsHaveModule } from "@/lib/org-module-check"
import { checkPermission, type Role } from "@/lib/permissions"
import { logAudit, prisma } from "@/lib/prisma"
import { orgRoleAccess, rememberRoleAccess } from "@/lib/role-access-server"
import { runWithTenant } from "@/lib/rls-context"
import { zoneDay } from "@/lib/sequence-touch-digest"
import { loadOrganizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { userOpensModule } from "@/lib/user-module-access"
import { LETTER_HOUR, letterWords, moneyLetter } from "./letter"
import { saveForecastKey } from "./settings"
import { expensesToLook } from "@/lib/finance/bank-statement/expenses-store"
import { loadForecast } from "./store"
import { forecastOf } from "./weeks"

export const MONEY_LETTER_ENTITY = "cash_forecast"
export const MONEY_LETTER_KIND = "cash_forecast.weekly"
const DEFAULT_ZONE = "Asia/Baku"
const zoneOf = (settings: unknown) => organizationTimezone(settings) ?? DEFAULT_ZONE

export function readLetterSettings(settings: unknown): WeeklyReportSettings {
  const stored = (settings as { cashForecast?: { letter?: Partial<Record<keyof WeeklyReportSettings, unknown>> } } | null)?.cashForecast?.letter ?? {}
  return {
    enabled: stored.enabled === true,
    enabledAt: typeof stored.enabledAt === "string" && !Number.isNaN(Date.parse(stored.enabledAt)) ? stored.enabledAt : null,
    people: Array.isArray(stored.people) ? stored.people.filter((id): id is string => typeof id === "string" && !!id).slice(0, REPORT_PEOPLE_MAX) : [],
  }
}

interface Person { id: string; name: string | null; email: string; role: string; hiddenModules: string[]; preferredLanguage: string | null }
/** Whoever may open «Pul proqnozu» themselves. */
async function readers(orgId: string): Promise<Person[]> {
  const people: (Omit<Person, "email"> & { email: string | null })[] = await prisma.user.findMany({
    where: { organizationId: orgId, isActive: true, platformSupport: false, role: { not: "reviewer" } },
    select: { id: true, name: true, email: true, role: true, hiddenModules: true, preferredLanguage: true }, orderBy: [{ name: "asc" }, { id: "asc" }],
  })
  return people.filter((person): person is Person => !!person.email && checkPermission(person.role as Role, "finance", "read", orgRoleAccess(orgId)) && userOpensModule(person, "finance"))
}
const languageOf = (person: { preferredLanguage: string | null }, own: Locale): Locale => ((locales as readonly string[]).includes(person.preferredLanguage ?? "") ? (person.preferredLanguage as Locale) : own)
/** The letter is the company's: nobody's own rows are marked in it. */
const COMPANY = (orgId: string) => ({ orgId, userId: null, role: "admin" })

export interface LetterPage {
  settings: WeeklyReportSettings
  people: { id: string; name: string; email: string; role: string }[]
  recipients: string[]
  nextDay: string
  /** null — no statement of the bank yet. */
  preview: string | null
}

export async function readLetterPage(orgId: string, locale: Locale, now = new Date()): Promise<LetterPage> {
  const org: { name: string; settings: unknown } = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true, settings: true } })
  const [people, facts, look, t] = await Promise.all([readers(orgId), loadForecast(COMPANY(orgId), null, now), expensesToLook(orgId, now), letterWords(locale)])
  const settings = readLetterSettings(org.settings)
  return {
    settings: { ...settings, people: settings.people.filter((id) => people.some((person) => person.id === id)) },
    people: people.map((person) => ({ id: person.id, name: person.name?.trim() || person.email, email: person.email, role: person.role })),
    recipients: reportRecipients(settings, people).map((person) => person.id),
    nextDay: nextReportDay(now, zoneOf(org.settings), LETTER_HOUR),
    preview: moneyLetter(facts, org.name, t, locale, look)?.html ?? null,
  }
}

export async function saveLetter(orgId: string, userId: string | null, body: unknown, now = new Date()): Promise<"ok" | "invalid" | "person_unknown"> {
  const org: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const before = readLetterSettings(org?.settings)
  const next = mergeWeeklyReportInput(before, body, now)
  if (!next) return "invalid"
  if (Array.isArray((body as { people?: unknown }).people)) {
    const may = new Set((await readers(orgId)).map((person) => person.id))
    if (next.people.some((id) => !may.has(id))) return "person_unknown"
  }
  await saveForecastKey(orgId, "letter", next)
  await logAudit(orgId, "update", "organization", orgId, "cashForecast.letter", { oldValue: before, newValue: next, userId: userId ?? undefined })
  return "ok"
}

/** «İndi mənə göndər»: to whoever pressed and to nobody else. */
export async function sendLetterToMe(orgId: string, userId: string, locale: Locale, now = new Date()): Promise<{ sentTo: string } | "NO_STATEMENT" | "MAIL_FAILED"> {
  const [me, org] = await Promise.all([
    prisma.user.findFirst({ where: { id: userId, organizationId: orgId, isActive: true }, select: { email: true } }) as Promise<{ email: string | null } | null>,
    prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true } }) as Promise<{ name: string }>,
  ])
  if (!me?.email) return "MAIL_FAILED"
  const letter = moneyLetter(await loadForecast(COMPANY(orgId), null, now), org.name, await letterWords(locale), locale, await expensesToLook(orgId, now))
  if (!letter) return "NO_STATEMENT"
  const sent = await sendEmail({ to: me.email, organizationId: orgId, transactional: true, ...letter })
  return sent.success ? { sentTo: me.email } : "MAIL_FAILED"
}

// ─── Monday ──────────────────────────────────────────────────────────────────

export interface LetterRun { organizations: number; told: number; mailFailed: number; failed: number }

export async function runMoneyLetters(now: Date): Promise<LetterRun> {
  const run: LetterRun = { organizations: 0, told: 0, mailFailed: 0, failed: 0 }
  const organizations: { id: string; name: string; settings: unknown; plan: string | null; addons: unknown; features: unknown; modules: unknown }[] = await prisma.organization.findMany({
    where: { isActive: true, settings: { path: ["cashForecast", "letter", "enabled"], equals: true } }, select: { id: true, name: true, settings: true, plan: true, addons: true, features: true, modules: true },
  })
  for (const org of organizations) {
    const zone = zoneOf(org.settings)
    const settings = readLetterSettings(org.settings)
    if (!reportIsDue(settings, now, zone, LETTER_HOUR) || !orgFieldsHaveModule(org, "finance")) continue
    try {
      await runWithTenant(org.id, () => sendFor(org, settings, zoneDay(now, zone).day, now, run))
    } catch (error) {
      run.failed += 1
      console.error("[cash forecast] weekly letter failed", error instanceof Error ? error.name : typeof error)
    }
  }
  return run
}

async function sendFor(org: { id: string; name: string; settings: unknown }, settings: WeeklyReportSettings, monday: string, now: Date, run: LetterRun): Promise<void> {
  rememberRoleAccess(org.id, org.settings)
  const people = reportRecipients(settings, await readers(org.id))
  const told: { userId: string }[] = await prisma.notification.findMany({ where: { organizationId: org.id, entityType: MONEY_LETTER_ENTITY, entityId: monday, userId: { in: people.map((person) => person.id) } }, select: { userId: true } })
  const waiting = people.filter((person) => !told.some((row) => row.userId === person.id))
  if (waiting.length === 0) return
  const facts = await loadForecast(COMPANY(org.id), null, now)
  const forecast = forecastOf(facts)
  if (!forecast) return
  run.organizations += 1
  const look = await expensesToLook(org.id, now)
  const own = await loadOrganizationLocale(org.id)
  for (const person of waiting) {
    const locale = languageOf(person, own)
    const letter = moneyLetter(facts, org.name, await letterWords(locale), locale, look)!
    const text = moneyWeeklyNotice(forecast.state)(locale)
    const row = await createNotification({ organizationId: org.id, userId: person.id, type: "info", ...text, entityType: MONEY_LETTER_ENTITY, entityId: monday, kind: MONEY_LETTER_KIND, idempotencyKey: `cash-forecast:v1:${monday}`, client: prisma })
    if (!row || !("createdNow" in row) || row.createdNow !== true) continue
    run.told += 1
    const sent = await sendEmail({ to: person.email, organizationId: org.id, transactional: true, ...letter })
    if (!sent.success) run.mailFailed += 1
    await deliverNotificationPush({ organizationId: org.id, userId: person.id, ...text, entityType: MONEY_LETTER_ENTITY, entityId: monday, kind: MONEY_LETTER_KIND, notificationId: row.id })
  }
}

/** Never throws: it runs after a scheduled route has answered. */
export async function moneyLetterTick(now: Date): Promise<void> {
  try {
    const run = await withJobLease({ name: "cash-forecast-letter", ttlMs: 10 * 60_000 }, () => runMoneyLetters(now))
    if (run.status !== "skipped" && run.value.organizations + run.value.failed > 0) console.info("[cash forecast] weekly letter", JSON.stringify(run.value))
  } catch (error) {
    console.error("[cash forecast] weekly letter run failed", error instanceof Error ? error.name : typeof error)
  }
}
