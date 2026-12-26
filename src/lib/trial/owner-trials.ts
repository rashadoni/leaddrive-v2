import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { getPlanDefaults } from "@/lib/plan-templates"
import { scheduleTenantDeletion } from "@/lib/tenant-provisioning"
import { consumePublicRateLimit } from "@/lib/public-abuse-guard"
import { inDemoSalesOrganization } from "@/lib/demo-center/sales-org"
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"
import { trialFullNotice, trialNudgeNotice } from "@/lib/notifications/crm-notice-text"
import { productLineOf, type ProductLine } from "@/lib/product-line"
import { NO_CRM_PASSWORD } from "@/lib/identity/no-crm-password"
import { TRIALS_PER_DAY, TRIAL_DAYS, TRIAL_KEPT_DAYS, readTrialState, trialDay, trialDaysLeft, trialEnded } from "./trial"
import { changeTrial } from "./trial-store"
import { readTrialPlan, type TrialPlan } from "./company-trial"

/**
 * LeadDrive's own side of the trials: the rows of «Управление клиентами», the two buttons on each
 * («+7 days», «move to a plan») and the hourly upkeep — the day-3 and two-days-left nudges to
 * whoever sells, and marking a company for deletion thirty days after its trial ended.
 *
 * Everything here crosses companies, so it runs under the RLS bypass; the callers are the platform
 * administrator's routes and the cron tick.
 */

const DAY_MS = 24 * 60 * 60_000
export const TRIAL_EXTEND_DAYS = 7

export type OwnerTrialRow = {
  id: string
  name: string
  line: ProductLine
  day: number
  of: number
  endsAt: string
  daysLeft: number
  ended: boolean
  /** The owner gave it days beyond the fourteen. */
  extended: boolean
  /** Marked for deletion: thirty days passed after the end. */
  leaving: boolean
  leads: number
  deals: number
  contacts: number
  /** Added in Personnel: what a company that took Personnel alone has to show. */
  employees: number
  lastSeenAt: string | null
  asked: string | null
  phone: string | null
  person: string | null
}

type TrialOrg = {
  id: string
  name: string
  settings: unknown
  plan: string
  addons: unknown
  features: unknown
  modules: unknown
  deletionScheduledAt: Date | null
  _count: { leads: number; deals: number; contacts: number }
}
type Signup = { madeOrganizationId: string | null; phone: string; personName: string }

/**
 * Every company that is on a trial it registered for itself, the newest first. A registration's row
 * names its company; a company moved to a plan has no trial in its settings and is not listed.
 */
export async function readOwnerTrials(now: Date = new Date()): Promise<OwnerTrialRow[]> {
  return await runWithRlsBypass(async () => {
    const signups: Signup[] = await prisma.trialSignup.findMany({
      where: { madeOrganizationId: { not: null } },
      orderBy: { finishedAt: "desc" },
      take: 200,
      select: { madeOrganizationId: true, phone: true, personName: true },
    })
    const ids = signups.map((row) => row.madeOrganizationId as string)
    if (ids.length === 0) return []
    const [organizations, seen, asked, staffed]: [
      TrialOrg[],
      Array<{ organizationId: string; _max: { lastLogin: Date | null } }>,
      Array<{ organizationId: string; requestedPlan: string }>,
      Array<{ organizationId: string; _count: { _all: number } }>,
    ] = await Promise.all([
      prisma.organization.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, settings: true, plan: true, addons: true, features: true, modules: true, deletionScheduledAt: true, _count: { select: { leads: true, deals: true, contacts: true } } },
      }),
      prisma.user.groupBy({ by: ["organizationId"], where: { organizationId: { in: ids }, platformSupport: false }, _max: { lastLogin: true } }),
      prisma.planRequest.findMany({ where: { organizationId: { in: ids }, status: "pending" }, orderBy: { createdAt: "asc" }, select: { organizationId: true, requestedPlan: true } }),
      prisma.user.groupBy({ by: ["organizationId"], where: { organizationId: { in: ids }, isActive: true, passwordHash: NO_CRM_PASSWORD }, _count: { _all: true } }),
    ])
    const organizationOf = new Map(organizations.map((organization) => [organization.id, organization]))
    const seenAt = new Map(seen.map((row) => [row.organizationId, row._max.lastLogin]))
    const askedPlan = new Map(asked.map((row) => [row.organizationId, row.requestedPlan]))
    const staff = new Map(staffed.map((row) => [row.organizationId, row._count._all]))
    const at = now.getTime()
    const rows: OwnerTrialRow[] = []
    for (const signup of signups) {
      const organization = organizationOf.get(signup.madeOrganizationId as string)
      const state = readTrialState(organization?.settings)
      if (!organization || !state) continue
      const day = trialDay(state.startedAt, state.endsAt, at) ?? { day: 1, of: TRIAL_DAYS }
      rows.push({
        id: organization.id,
        name: organization.name,
        line: productLineOf(organization),
        day: day.day,
        of: day.of,
        endsAt: state.endsAt,
        daysLeft: trialDaysLeft(state.endsAt, at) ?? 0,
        ended: trialEnded(state.endsAt, at),
        extended: day.of > TRIAL_DAYS,
        leaving: organization.deletionScheduledAt !== null,
        leads: organization._count.leads,
        deals: organization._count.deals,
        contacts: organization._count.contacts,
        employees: staff.get(organization.id) ?? 0,
        lastSeenAt: seenAt.get(organization.id)?.toISOString() ?? null,
        asked: askedPlan.get(organization.id) ?? null,
        phone: signup.phone,
        person: signup.personName,
      })
    }
    return rows
  })
}

export type TrialChange =
  | { kind: "not_found" | "not_on_trial" | "bad_plan" | "busy" }
  | { kind: "extended"; endsAt: string }
  | { kind: "moved"; plan: TrialPlan }

/** «+7 days»: from the trial's end, or from now when it is already over. A company marked for deletion comes back. */
export async function extendTrial(organizationId: string, now: Date = new Date()): Promise<TrialChange> {
  return await runWithRlsBypass(async () => {
    const change = await changeTrial(
      organizationId,
      (state) => (state ? { ...state, endsAt: new Date(Math.max(Date.parse(state.endsAt), now.getTime()) + TRIAL_EXTEND_DAYS * DAY_MS).toISOString() } : undefined),
      { isActive: true, deletionScheduledAt: null },
    )
    if (change.kind === "not_found" || change.kind === "busy") return { kind: change.kind }
    if (change.kind === "kept" || !change.state) return { kind: "not_on_trial" }
    // The upkeep had finished with a company it marked for deletion; it looks at this one again.
    await prisma.trialSignup.updateMany({ where: { madeOrganizationId: organizationId }, data: { markedAt: null } })
    return { kind: "extended", endsAt: change.state.endsAt }
  })
}

/**
 * «Move to a plan»: the company stops being a trial — the plan and its limits are set, the trial
 * leaves its settings (and with it the trial's AI limit), its pending request is answered. What is
 * switched on in its menu stays as the person chose; modules are switched on the company's own card.
 */
export async function moveTrialToPlan(organizationId: string, planInput: unknown): Promise<TrialChange> {
  const plan = readTrialPlan(planInput)
  if (!plan) return { kind: "bad_plan" }
  const defaults = await getPlanDefaults(plan)
  return await runWithRlsBypass(async () => {
    const change = await changeTrial(
      organizationId,
      (state) => (state ? null : undefined),
      { plan, maxUsers: defaults.maxUsers, maxContacts: defaults.maxContacts, isActive: true, deletionScheduledAt: null },
    )
    if (change.kind === "not_found" || change.kind === "busy") return { kind: change.kind }
    if (change.kind === "kept") return { kind: "not_on_trial" }
    await prisma.planRequest.updateMany({ where: { organizationId, status: "pending" }, data: { status: "approved" } })
    return { kind: "moved", plan }
  })
}

type Told = { companyName: string; day: number; leads: number; deals: number; employees: number; daysLeft: number; quietDays: number | null }

async function tellSellers(type: "info" | "warning", text: ReturnType<typeof trialNudgeNotice>): Promise<void> {
  await inDemoSalesOrganization(async (organizationId) => {
    const admins: Array<{ id: string }> = await prisma.user.findMany({
      where: { organizationId, isActive: true, role: { in: ["admin", "superadmin"] } },
      select: { id: true },
    })
    await notifyPeopleInLanguage({ organizationId, userIds: admins.map((admin) => admin.id), type, entityType: "lead", push: true, text })
  })
}

/** The day's cap of new trials was reached: said to whoever sells, once a day however many people hit it. */
export async function tellOwnerTrialsAreFull(): Promise<void> {
  const first = await consumePublicRateLimit("trial-full-told", "platform", { maxRequests: 1, windowSeconds: 24 * 60 * 60 })
  if (!first.allowed) return
  await tellSellers("warning", trialFullNotice({ count: TRIALS_PER_DAY }))
}

/**
 * The hourly upkeep. Two nudges per trial — on its third day («9 leads, time to call») and two days
 * before the end — and the mark for deletion thirty days after the end. Each nudge is claimed on the
 * registration's row before it is sent, so an hour's tick says it once. Marking deletes nothing by
 * itself: the queue is the platform administrator's, and they can take a company out of it.
 */
export async function runTrialUpkeep(now: Date = new Date()): Promise<{ nudged: number; marked: number }> {
  const rows = await readOwnerTrials(now)
  let nudged = 0
  let marked = 0
  for (const row of rows) {
    if (row.ended) continue
    try {
      const quietDays = row.lastSeenAt ? Math.floor((now.getTime() - Date.parse(row.lastSeenAt)) / DAY_MS) : null
      const told: Told = { companyName: row.name, day: row.day, leads: row.leads, deals: row.deals, employees: row.employees, daysLeft: row.daysLeft, quietDays: null }
      if (row.day === 3) {
        const claimed = await runWithRlsBypass(() => prisma.trialSignup.updateMany({ where: { madeOrganizationId: row.id, day3ToldAt: null }, data: { day3ToldAt: now } }))
        if (!claimed.count) continue
        await tellSellers("info", trialNudgeNotice({ company: told.companyName, ...told }))
        nudged += 1
      } else if (row.daysLeft === 2) {
        const endsAt = new Date(row.endsAt)
        const claimed = await runWithRlsBypass(() => prisma.trialSignup.updateMany({
          where: { madeOrganizationId: row.id, OR: [{ endToldFor: null }, { endToldFor: { not: endsAt } }] },
          data: { endToldFor: endsAt },
        }))
        if (!claimed.count) continue
        // Three days without a sign-in is the other message: not «call, they are busy» but «they have left».
        await tellSellers("info", trialNudgeNotice({ company: told.companyName, ...told, quietDays: quietDays !== null && quietDays >= 3 ? quietDays : null }))
        nudged += 1
      }
    } catch (error) {
      console.error("[trial] a nudge was not sent", error instanceof Error ? error.name : typeof error)
    }
  }
  // Thirty days after a trial's end its company goes to the deletion queue. A registration the
  // upkeep has finished with (`markedAt`) is not looked at again, so the oldest never hide the next.
  const longOver = now.getTime() - TRIAL_KEPT_DAYS * DAY_MS
  const old: Array<{ id: string; madeOrganizationId: string | null }> = await runWithRlsBypass(() => prisma.trialSignup.findMany({
    where: { madeOrganizationId: { not: null }, markedAt: null, finishedAt: { lt: new Date(longOver - TRIAL_DAYS * DAY_MS) } },
    orderBy: { finishedAt: "asc" },
    take: 50,
    select: { id: true, madeOrganizationId: true },
  }))
  for (const signup of old) {
    try {
      const organizationId = signup.madeOrganizationId as string
      const organization: { settings: unknown; deletionScheduledAt: Date | null } | null = await runWithRlsBypass(() =>
        prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true, deletionScheduledAt: true } }))
      const state = readTrialState(organization?.settings)
      // Still running (it was extended): looked at again next hour.
      if (organization && state && Date.parse(state.endsAt) >= longOver) continue
      if (organization && state && !organization.deletionScheduledAt) {
        await runWithRlsBypass(() => scheduleTenantDeletion(organizationId))
        marked += 1
      }
      await runWithRlsBypass(() => prisma.trialSignup.updateMany({ where: { id: signup.id }, data: { markedAt: now } }))
    } catch (error) {
      console.error("[trial] a company was not marked", error instanceof Error ? error.name : typeof error)
    }
  }
  return { nudged, marked }
}
