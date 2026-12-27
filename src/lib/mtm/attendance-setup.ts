import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { addDateKeyDays, currentDateKey } from "@/lib/mtm/mobile-week"
import { readAttendanceRules } from "@/lib/mtm/attendance-rule-store"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import { firstAppSignIns } from "@/lib/mtm/attendance-employee-store"
import { ATTENDANCE_QR_RULE_KEY } from "@/lib/mtm/attendance-qr-policy"

/**
 * Personnel → «Bu gün» for a company that is only beginning (owner, 2026-12-27, mock
 * `docs/mockups/staffdrive-first-steps` — «Давай, строй»). It was six links to six pages (2026-10-15): the rules came
 * before anybody was added, and the company's own details were not asked at all, so its first orders had blanks.
 *
 * `steps` are the five questions of the first day, asked on one page. `later` is what can wait: it shows once people
 * are marking and leaves as it gets done. Each is read from the data it stands for; only two answers leave no trace of
 * their own — «just a button» and «I handed the app out» — and those are kept in one setting.
 */
export const ATTENDANCE_FIRST_STEPS = ["company", "hours", "employees", "marking", "app"] as const
export type AttendanceFirstStep = (typeof ATTENDANCE_FIRST_STEPS)[number]
export const ATTENDANCE_MARKINGS = ["button", "qr", "double"] as const
export type AttendanceMarking = (typeof ATTENDANCE_MARKINGS)[number]
export type AttendanceLater = "company" | "hours" | "holidays" | "marking" | "screen" | "consent" | "leave" | "contracts" | "pay"
export type AttendanceSetup = {
  /** first — questions left and nobody marks yet; ready — all answered, waiting for the first mark; running — people mark. */
  phase: "first" | "ready" | "running"
  steps: Array<{ key: AttendanceFirstStep; done: boolean }>
  later: AttendanceLater[]
  marking: AttendanceMarking | null
  /** An office is on the map already: the question of its place is not asked twice. */
  hasBranch: boolean
  /** What the app asks for before the number: whoever is handed the app has to be told it. */
  companySlug: string
  /** Everybody but the administrators, the newest first; the page draws the first few. */
  employees: number
  inApp: number
  people: Array<{ name: string; inApp: boolean }>
  /** The company's very first mark, while it is news (today's or yesterday's). */
  firstMark: { name: string; at: string } | null
}

export const ATTENDANCE_FIRST_STEPS_KEY = "attendanceFirstSteps"
type Kept = { marking?: AttendanceMarking; sharedAt?: string }
const keptOf = (value: unknown): Kept => {
  const row = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
  return { ...(ATTENDANCE_MARKINGS.includes(row.marking as AttendanceMarking) ? { marking: row.marking as AttendanceMarking } : {}),
    ...(typeof row.sharedAt === "string" ? { sharedAt: row.sharedAt } : {}) }
}
const filled = (value: unknown) => typeof value === "string" && value.trim() !== ""

/** Runs in the tenant's RLS context (the attendance route wrapper provides it). */
export async function readAttendanceSetup(organizationId: string, timezone: string, options: { canEditCompany: boolean; now?: Date }): Promise<AttendanceSetup> {
  const now = options.now ?? new Date(), today = currentDateKey(now, timezone)
  const monthAgo = new Date(`${addDateKeyDays(today, -30)}T00:00:00.000Z`)
  const [organization, rules, holidays, branches, hired, tracked, marked, first, settings, screens, policies, contracts, payrolls] = await Promise.all([
    prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true, slug: true } }),
    readAttendanceRules(organizationId),
    prisma.mtmWorkCalendarDay.count({ where: { organizationId, kind: { in: ["PUBLIC_HOLIDAY", "COMPANY_HOLIDAY"] }, date: { gte: new Date(`${today.slice(0, 4)}-01-01T00:00:00.000Z`) } } }),
    // A branch counts while its latest revision is active (revisions are never updated).
    prisma.$queryRaw<{ count: bigint }[]>`SELECT count(*)::bigint AS count FROM mtm_attendance_branches b
      WHERE b."organizationId" = ${organizationId} AND (SELECT r.active FROM mtm_attendance_branch_revisions r
        WHERE r."organizationId" = b."organizationId" AND r."branchId" = b.id ORDER BY r.version DESC LIMIT 1)`,
    // Leave is counted from the hire date; without one there is no balance to show.
    prisma.$queryRaw<{ agentId: string }[]>`SELECT DISTINCT "agentId" FROM workforce_employment_events WHERE "organizationId" = ${organizationId} AND kind IN ('HIRE', 'REHIRE')`,
    prisma.mtmAgent.findMany({ where: { organizationId, status: "ACTIVE", attendanceExcluded: false, ...ATTENDANCE_TRACKED_CARD_WHERE }, select: { id: true, name: true, userId: true, user: { select: { role: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
    prisma.mtmAgentWorkday.findMany({ where: { organizationId, startedAt: { gte: monthAgo } }, select: { agentId: true }, distinct: ["agentId"] }),
    prisma.mtmAgentWorkday.findFirst({ where: { organizationId, agent: ATTENDANCE_TRACKED_CARD_WHERE }, orderBy: { startedAt: "asc" }, select: { startedAt: true, agent: { select: { name: true } } } }),
    prisma.mtmSetting.findMany({ where: { organizationId, key: { in: [ATTENDANCE_FIRST_STEPS_KEY, ATTENDANCE_QR_RULE_KEY] } }, select: { key: true, value: true } }),
    prisma.mtmAttendanceBranchScreen.count({ where: { organizationId, pairedAt: { not: null }, revokedAt: null } }),
    prisma.$queryRaw<{ enabled: boolean }[]>`SELECT enabled FROM mtm_attendance_location_policies WHERE "organizationId" = ${organizationId} ORDER BY version DESC LIMIT 1`,
    prisma.mtmEmployeeSignDocument.count({ where: { organizationId, templateKey: "contract" } }),
    prisma.mtmPayrollRun.count({ where: { organizationId } }),
  ])
  const trackedIds = new Set(tracked.map(card => card.id))
  // Every administrator has a card from the first minute: whoever registered the company is not its first employee.
  const employees = tracked.filter(card => card.user?.role !== "admin" && card.user?.role !== "superadmin")
  const signedIn = await firstAppSignIns(prisma, organizationId, employees)
  const running = marked.some(row => trackedIds.has(row.agentId))
  const hasBranch = Number(branches[0]?.count ?? 0) > 0
  const setting = (key: string) => settings.find(row => row.key === key)?.value
  const kept = keptOf(setting(ATTENDANCE_FIRST_STEPS_KEY)), qr = setting(ATTENDANCE_QR_RULE_KEY) === true, consent = policies[0]?.enabled === true
  const invoice = ((organization?.settings ?? {}) as { invoice?: Record<string, unknown> }).invoice ?? {}
  const answered: Record<AttendanceFirstStep, boolean> = {
    company: filled(invoice.companyVoen) && filled(invoice.companyName),
    hours: rules.length > 0,
    employees: employees.length > 0,
    marking: hasBranch || kept.marking !== undefined,
    app: running || kept.sharedAt !== undefined,
  }
  // The company's details belong to whoever changes settings: HR without that right is not asked for them.
  const steps = ATTENDANCE_FIRST_STEPS.filter(key => key !== "company" || options.canEditCompany).map(key => ({ key, done: answered[key] }))
  const young = !first || first.startedAt >= monthAgo
  const later: Array<[AttendanceLater, boolean]> = [
    ["company", options.canEditCompany && !answered.company],
    ["hours", !answered.hours],
    ["marking", !answered.marking],
    ["screen", qr && hasBranch && screens === 0],
    ["consent", kept.marking === "double" && !consent],
    ["holidays", holidays === 0],
    ["leave", !hired.some(row => trackedIds.has(row.agentId))],
    // Offered while the company is new, not for ever: many never keep these here.
    ["contracts", young && contracts === 0],
    ["pay", young && payrolls === 0],
  ]
  const phase = running ? "running" as const : steps.every(step => step.done) ? "ready" as const : "first" as const
  const news = running && first && currentDateKey(first.startedAt, timezone) >= addDateKeyDays(today, -1)
  return {
    phase, steps, hasBranch, companySlug: organization?.slug ?? "", employees: employees.length, inApp: signedIn.size,
    people: employees.slice(0, 5).map(card => ({ name: card.name, inApp: signedIn.has(card.id) })),
    // In «first» the questions themselves say what is missing.
    later: phase === "first" ? [] : later.filter(([, open]) => open).map(([key]) => key),
    marking: kept.marking ?? (hasBranch ? consent ? "double" : qr ? "qr" : "button" : null),
    firstMark: news ? { name: first!.agent.name, at: first!.startedAt.toISOString() } : null,
  }
}

/** The two answers that leave no data of their own. */
export async function keepAttendanceFirstStep(organizationId: string, answer: { marking: AttendanceMarking } | { shared: true }, now = new Date()) {
  const where = { organizationId_key: { organizationId, key: ATTENDANCE_FIRST_STEPS_KEY } }
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-attendance-first-steps:${organizationId}`}, 0))`
    const kept = keptOf((await tx.mtmSetting.findUnique({ where, select: { value: true } }))?.value)
    const value = "marking" in answer ? { ...kept, marking: answer.marking } : { ...kept, sharedAt: kept.sharedAt ?? now.toISOString() }
    await tx.mtmSetting.upsert({ where, create: { organizationId, key: ATTENDANCE_FIRST_STEPS_KEY, value }, update: { value } })
  })
}
