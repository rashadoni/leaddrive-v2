/**
 * The readings of the tax portal (rules: rules.ts). The server never talks to the portal: the extension asks whether it may
 * read now, says that it began and how it ended. How many invoices are new is counted here, not told by it.
 * Runs inside the tenant scope of the caller.
 */
import { logAudit, prisma } from "@/lib/prisma"
import { checkPermission } from "@/lib/permissions"
import { DEAD_E_QAIME_STATUSES } from "@/lib/finance/e-qaime-analysis"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { createNotification } from "@/lib/notifications"
import { eQaimeFreshNotice, eQaimeSignInNotice } from "@/lib/notifications/crm-notice-text"
import { readersLanguages } from "@/lib/notifications/notify-in-language"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { userOpensModule } from "@/lib/user-module-access"
import {
  autoState, autoTurn, callsForSignIn, clockOf, lookBackFrom, nextReading, readAutoSettings, ribbonOf,
  type AutoSettings, type AutoState, type Clock, type Outcome, type Reading, type Ribbon,
} from "./rules"

export const E_QAIME_NOTICE_ENTITY = "e_qaime"
const DAY_MS = 86_400_000
/** What was issued longer ago is an old period somebody loads, not news. */
const NEWS_DAYS = 40

type Row = Reading & { id: string; ownVoen: string; userId: string | null; toldAt: Date | null }
const ROW = { id: true, ownVoen: true, userId: true, startedAt: true, outcome: true, fresh: true, toldAt: true } as const
interface Person { id: string; name: string | null; email: string; role: string; hiddenModules: unknown }

async function settingsOf(orgId: string) {
  const org: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const requisites = (org?.settings as { invoice?: { companyVoen?: unknown } } | null)?.invoice?.companyVoen
  return { auto: readAutoSettings(org?.settings), zone: organizationTimezone(org?.settings) ?? "Asia/Baku", voen: typeof requisites === "string" ? requisites.trim() : "" }
}
/**
 * By itself only a company of ours is read: named in our requisites, or whose invoices a person brought here before. An
 * accountant signs in on the portal for other firms too, and those must not arrive here on their own.
 */
const isOurs = async (orgId: string, ownVoen: string, requisites: string) => ownVoen === requisites || !!(await prisma.eQaimeInvoice.findFirst({ where: { organizationId: orgId, ownVoen }, select: { id: true } }))
/** Whoever opens «Maliyyə»: the only ones a notice about an invoice can go to. */
async function financePeople(orgId: string): Promise<Person[]> {
  const people: Person[] = await prisma.user.findMany({
    where: { organizationId: orgId, isActive: true, platformSupport: false, role: { not: "reviewer" } }, select: { id: true, name: true, email: true, role: true, hiddenModules: true }, orderBy: { name: "asc" },
  })
  return people.filter((one) => checkPermission(one.role as Parameters<typeof checkPermission>[0], "finance", "read") && userOpensModule(one, "finance"))
}
const lastOf = (orgId: string, where: { ownVoen?: string; outcome?: Outcome } = {}): Promise<Row | null> => prisma.eQaimeReading.findFirst({ where: { organizationId: orgId, ...where }, orderBy: [{ startedAt: "desc" }, { id: "desc" }], select: ROW })
const spot = (row: Row | null, zone: string) => (row ? clockOf(row.startedAt, zone) : null)

export interface AutoView {
  settings: AutoSettings
  state: AutoState
  last: { day: string; minute: number } | null
  next: { day: string; minute: number } | null
  today: string
  ribbon: Ribbon
  /** Invoices that came today, with the minute they were first seen. */
  fresh: { id: string; minute: number }[]
  /** Only for whoever may change it. */
  people: { id: string; name: string; role: string }[]
}
export async function loadAuto(orgId: string, canWrite: boolean, now = new Date()): Promise<AutoView> {
  const { auto, zone } = await settingsOf(orgId)
  const clock = clockOf(now, zone)
  const [recent, lastDone, people] = await Promise.all([
    prisma.eQaimeReading.findMany({ where: { organizationId: orgId, outcome: "done", startedAt: { gte: new Date(now.getTime() - DAY_MS - 3_600_000) } }, orderBy: { startedAt: "asc" }, select: ROW, take: 500 }) as Promise<Row[]>,
    lastOf(orgId, { outcome: "done" }),
    canWrite ? financePeople(orgId) : Promise.resolve([]),
  ])
  const today = recent.map((row) => ({ row, at: clockOf(row.startedAt, zone) })).filter(({ at }) => at.day === clock.day)
  const news = today.filter(({ row }) => row.fresh > 0)
  const came: { id: string; createdAt: Date }[] = news.length === 0 ? [] : await prisma.eQaimeInvoice.findMany({
    where: { organizationId: orgId, direction: "inbox", createdAt: { gte: news[0].row.startedAt }, issuedAt: { gte: new Date(now.getTime() - NEWS_DAYS * DAY_MS) } }, select: { id: true, createdAt: true }, take: 500,
  })
  const last = spot(lastDone, zone)
  return {
    settings: auto, state: autoState(auto, clock, last), last, next: nextReading(auto, clock, last), today: clock.day,
    ribbon: ribbonOf(auto, clock, today.map(({ row, at }) => ({ minute: at.minute, fresh: row.fresh }))),
    fresh: came.map((one) => ({ id: one.id, minute: clockOf(one.createdAt, zone).minute })),
    people: people.map((one) => ({ id: one.id, name: one.name || one.email, role: one.role })),
  }
}

export class AutoError extends Error { constructor(readonly code: "PERSON_UNKNOWN") { super(code) } }
export async function saveAuto(orgId: string, userId: string | null, next: AutoSettings): Promise<void> {
  const known = new Set((await financePeople(orgId)).map((one) => one.id))
  if (next.people.some((id) => !known.has(id))) throw new AutoError("PERSON_UNKNOWN")
  const { auto: before } = await settingsOf(orgId)
  await prisma.$executeRaw`UPDATE "organizations" SET "settings" = jsonb_set(COALESCE("settings", '{}'::jsonb), '{eQaimeAuto}', ${JSON.stringify(next)}::jsonb) WHERE "id" = ${orgId}`
  await logAudit(orgId, "update", "organization", orgId, "E-qaimə", { oldValue: { eQaimeAuto: before }, newValue: { eQaimeAuto: next }, userId: userId ?? undefined })
}

/** What the extension does next, on the organization's clock. */
export async function askTurn(orgId: string, ownVoen: string, now = new Date()) {
  const { auto, zone, voen } = await settingsOf(orgId)
  if (auto.on && !(await isOurs(orgId, ownVoen, voen))) return { on: false, until: auto.to, every: auto.every, due: false, keep: false, askIn: 300 }
  const last = await lastOf(orgId, { ownVoen })
  return { on: auto.on, until: auto.to, every: auto.every, ...autoTurn(auto, clockOf(now, zone), last, now) }
}

/**
 * A reading begins. By itself — only if it is still its turn, looked at again under a lock: two tabs of the portal, or two
 * accountants, ask in the same second. A person's own press always begins.
 */
export async function beginReading(orgId: string, userId: string | null, ownVoen: string, byItself: boolean, now = new Date()): Promise<{ id: string; from: string | null } | null> {
  const { auto, zone, voen } = await settingsOf(orgId)
  if (byItself && !(await isOurs(orgId, ownVoen, voen))) return null
  const clock = clockOf(now, zone)
  return prisma.$transaction(async (tx: typeof prisma) => {
    await tx.$queryRaw`SELECT "id" FROM "organizations" WHERE "id" = ${orgId} FOR NO KEY UPDATE`
    const [last, lastDone, known] = await Promise.all([
      tx.eQaimeReading.findFirst({ where: { organizationId: orgId, ownVoen }, orderBy: [{ startedAt: "desc" }, { id: "desc" }], select: ROW }) as Promise<Row | null>,
      tx.eQaimeReading.findFirst({ where: { organizationId: orgId, ownVoen, outcome: "done" }, orderBy: { startedAt: "desc" }, select: { startedAt: true } }) as Promise<{ startedAt: Date } | null>,
      tx.eQaimeInvoice.findFirst({ where: { organizationId: orgId, ownVoen }, orderBy: { portalSyncedAt: "desc" }, select: { portalSyncedAt: true } }) as Promise<{ portalSyncedAt: Date } | null>,
    ])
    if (byItself && !autoTurn(auto, clock, last, now).due) return null
    const before = lastDone?.startedAt ?? known?.portalSyncedAt ?? null
    const row = await tx.eQaimeReading.create({ data: { organizationId: orgId, ownVoen, userId, byItself, first: !known, startedAt: now }, select: { id: true } })
    return { id: row.id as string, from: lookBackFrom(clock.day, before ? clockOf(before, zone).day : null) }
  })
}

/** It ended. The first word counts: said twice, nobody is told twice. */
export async function endReading(orgId: string, id: string, outcome: Exclude<Outcome, "running">, now = new Date()): Promise<{ fresh: number } | null> {
  const row: { ownVoen: string; startedAt: Date; first: boolean } | null = await prisma.eQaimeReading.findFirst({ where: { id, organizationId: orgId }, select: { ownVoen: true, startedAt: true, first: true } })
  if (!row) return null
  // The very first reading brings a whole history: none of it is news.
  const news: { counterpartyName: string; totalAmount: unknown; status: string }[] = outcome !== "done" || row.first ? [] : await prisma.eQaimeInvoice.findMany({
    where: { organizationId: orgId, ownVoen: row.ownVoen, direction: "inbox", createdAt: { gte: row.startedAt }, issuedAt: { gte: new Date(row.startedAt.getTime() - NEWS_DAYS * DAY_MS) } },
    select: { counterpartyName: true, totalAmount: true, status: true }, orderBy: { totalAmount: "desc" }, take: 500,
  })
  const fresh = news.filter((one) => !DEAD_E_QAIME_STATUSES.includes(one.status))
  const mine = await prisma.eQaimeReading.updateMany({ where: { id, organizationId: orgId, outcome: "running" }, data: { outcome, fresh: fresh.length, endedAt: now } })
  if (mine.count === 0) return { fresh: 0 }
  if (fresh.length > 0) {
    const { auto } = await settingsOf(orgId)
    if (auto.on) await tell(orgId, auto.people, eQaimeFreshNotice(fresh.map((one) => ({ party: one.counterpartyName, amount: decimalToNumber(one.totalAmount as Parameters<typeof decimalToNumber>[0]) }))), "info", "e_qaime.new", id, auto.push)
  }
  return { fresh: fresh.length }
}

async function tell(orgId: string, people: readonly string[], text: ReturnType<typeof eQaimeFreshNotice>, type: "info" | "warning", kind: string, entityId: string, push: boolean): Promise<number> {
  const open = new Set((await financePeople(orgId)).map((one) => one.id))
  const whom = people.filter((id) => open.has(id))
  if (whom.length === 0) return 0
  const languageOf = await readersLanguages(orgId, whom)
  for (const userId of whom) {
    await createNotification({ organizationId: orgId, userId, ...text(languageOf(userId)), type, entityType: E_QAIME_NOTICE_ENTITY, entityId, kind, push })
      .catch((error: unknown) => console.error("[e-qaime auto] notice was not written", error instanceof Error ? error.name : typeof error))
  }
  return whom.length
}

/** Nothing is being read in the hours it should be: whoever signed in last is told, else those chosen; once a silence. */
export async function callForSignIn(org: { id: string; settings: unknown }, now: Date): Promise<number> {
  const auto = readAutoSettings(org.settings)
  if (!auto.on) return 0
  const zone = organizationTimezone(org.settings) ?? "Asia/Baku"
  const clock: Clock = clockOf(now, zone)
  const last = await lastOf(org.id, { outcome: "done" })
  const why = callsForSignIn(auto, clock, spot(last, zone), last?.toldAt ? clockOf(last.toldAt, zone).day : null)
  if (!last || !why) return 0
  const mine = await prisma.eQaimeReading.updateMany({ where: { id: last.id, organizationId: org.id, toldAt: last.toldAt }, data: { toldAt: now } })
  if (mine.count === 0) return 0
  const minute = spot(last, zone)!.minute
  const text = eQaimeSignInNotice(why === "stopped" ? `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}` : null)
  const told = last.userId ? await tell(org.id, [last.userId], text, "warning", "e_qaime.sign_in", last.id, true) : 0
  return told || tell(org.id, auto.people, text, "warning", "e_qaime.sign_in", last.id, auto.push)
}

/** Readings older than this say nothing to anyone. */
const KEEP_DAYS = 60
export async function runEQaimeAuto(now: Date): Promise<{ told: number }> {
  let told = 0
  const organizations: { id: string; settings: unknown }[] = await prisma.organization.findMany({ where: { isActive: true, settings: { path: ["eQaimeAuto", "on"], equals: true } }, select: { id: true, settings: true } })
  for (const org of organizations) {
    try { told += await callForSignIn(org, now) } catch (error) { console.error("[e-qaime auto] an organization failed", error instanceof Error ? error.name : typeof error) }
  }
  if (now.getUTCHours() === 1 && now.getUTCMinutes() < 10) await prisma.eQaimeReading.deleteMany({ where: { startedAt: { lt: new Date(now.getTime() - KEEP_DAYS * DAY_MS) } } })
  return { told }
}
