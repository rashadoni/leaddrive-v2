/**
 * «Проверять каждую ночь» (ERP card 048, rule D-7.14): the same check, asked by the program between three and six in the morning by the company's clock. What
 * was not found the last time is told to the chief accountant, and so is a night that did not come: a check that is off must not pass for a clean one.
 *
 * Rides `/api/cron/commitment-escalation` after its answer, under a lease of its own.
 */
import { withJobLease } from "@/lib/cron/job-lease"
import { effectiveProfile, erpRights } from "@/lib/erp/access"
import { isMissed, MISSED_HOURS, newlyFound, NIGHT_HOURS, type ExpressResult } from "@/lib/erp/express-check"
import { EXPRESS_FOUND_KIND, EXPRESS_MISSED_KIND, EXPRESS_NOTICE_ENTITY, expressNoticeId } from "@/lib/notifications/erp-express-notice"
import { lastNight, lastRun, nightsSince, runExpress, usualMonth } from "@/lib/erp/express-check-store"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { organizationClock } from "@/lib/erp/organization-clock"
import { createNotification, deliverNotificationPush } from "@/lib/notifications"
import { expressFoundNotice, expressMissedNotice, type NoticeText } from "@/lib/notifications/crm-notice-text"
import { readersLanguages } from "@/lib/notifications/notify-in-language"
import { orgFieldsHaveModule } from "@/lib/org-module-check"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { orgRoleAccess, rememberRoleAccess } from "@/lib/role-access-server"

export interface ExpressNight { organizations: number; runs: number; told: number; missed: number; failed: number }
interface Org { id: string; settings: unknown; plan: string | null; addons: unknown; features: unknown; modules: unknown }

/** The chief accountant; where nobody was given that work — whoever keeps the settings of the books. */
async function chiefs(orgId: string): Promise<string[]> {
  const people: { id: string; role: string; erpProfile: string | null }[] = await prisma.user.findMany({ where: { organizationId: orgId, isActive: true, platformSupport: false, role: { not: "reviewer" } }, select: { id: true, role: true, erpProfile: true } })
  const named = people.filter((one) => effectiveProfile(one.role, one.erpProfile) === "chief")
  return (named.length ? named : people.filter((one) => { const may = erpRights(one, orgRoleAccess(orgId)); return may.settings && may.reads.accounting })).map((one) => one.id)
}
/** One row for a person under the key, whatever asks for it again; how many were told now. */
async function tell(orgId: string, text: NoticeText, kind: string, entityId: string, key: string): Promise<number> {
  const people = await chiefs(orgId)
  const languageOf = await readersLanguages(orgId, people)
  let told = 0
  for (const userId of people) {
    const notice = { ...text(languageOf(userId)), type: "warning" as const, entityType: EXPRESS_NOTICE_ENTITY, entityId, kind }
    const row = await createNotification({ organizationId: orgId, userId, ...notice, idempotencyKey: key, client: prisma })
    if (!row || !("createdNow" in row) || row.createdNow !== true) continue
    told += 1
    await deliverNotificationPush({ organizationId: orgId, userId, ...notice, notificationId: row.id })
  }
  return told
}

async function nightOf(org: Org, since: Date | null, now: Date, run: ExpressNight): Promise<void> {
  rememberRoleAccess(org.id, org.settings)
  const clock = await organizationClock(org.id), local = clock(now), hour = Number(local.slice(11, 13)), today = local.slice(0, 10)
  const atNight = hour >= NIGHT_HOURS.from && hour < NIGHT_HOURS.to, inTheMorning = hour >= MISSED_HOURS.from && hour < MISSED_HOURS.to
  if (!atNight && !inTheMorning) return
  run.organizations += 1
  for (const entity of await listLegalEntities(org.id)) {
    const last = await lastNight(org.id, entity.id)
    const month = await usualMonth(org.id, entity, local)
    if (inTheMorning) {
      if (!isMissed(now, await nightsSince(org.id, entity.id, since), last)) continue
      run.missed += await tell(org.id, expressMissedNotice({ organization: entity.name, last: last ? clock(last).slice(0, 10) : null }), EXPRESS_MISSED_KIND, expressNoticeId(entity.id, month), `erp-express-missed:v1:${entity.id}:${today}`)
      continue
    }
    if (last && clock(last).slice(0, 10) === today) continue
    try {
      const before = (await lastRun(org.id, entity, month))?.results as ExpressResult[] | undefined
      const { id, results } = await runExpress(org.id, null, entity, month, now)
      run.runs += 1
      const fresh = newlyFound(results, before ?? null)
      if (fresh.length) run.told += await tell(org.id, expressFoundNotice({ organization: entity.name, month, count: fresh.length }), EXPRESS_FOUND_KIND, expressNoticeId(entity.id, month), `erp-express-found:v1:${id}`)
    } catch (error) {
      // The next tick of this night asks again; a night without a run is told about in the morning.
      run.failed += 1
      console.error("[erp express] night check failed", error instanceof Error ? error.name : typeof error)
    }
  }
}

export async function runExpressNights(now: Date): Promise<ExpressNight> {
  const run: ExpressNight = { organizations: 0, runs: 0, told: 0, missed: 0, failed: 0 }
  const asked: { organizationId: string; nightlySince: Date | null }[] = await prisma.erpExpressSetting.findMany({ where: { nightly: true }, select: { organizationId: true, nightlySince: true } })
  if (!asked.length) return run
  const organizations: Org[] = await prisma.organization.findMany({ where: { id: { in: asked.map((one) => one.organizationId) }, isActive: true }, select: { id: true, settings: true, plan: true, addons: true, features: true, modules: true } })
  for (const org of organizations) {
    if (!orgFieldsHaveModule(org, "accounting")) continue
    try {
      await runWithTenant(org.id, () => nightOf(org, asked.find((one) => one.organizationId === org.id)!.nightlySince, now, run))
    } catch (error) {
      run.failed += 1
      console.error("[erp express] night of a company failed", error instanceof Error ? error.name : typeof error)
    }
  }
  return run
}

/** Never throws: it runs after a scheduled route has answered. */
export async function expressNightTick(now: Date): Promise<void> {
  try {
    const run = await withJobLease({ name: "erp-express-night", ttlMs: 10 * 60_000 }, () => runExpressNights(now))
    if (run.status !== "skipped" && run.value.runs + run.value.missed + run.value.failed > 0) console.info("[erp express] night", JSON.stringify(run.value))
  } catch (error) {
    console.error("[erp express] night run failed", error instanceof Error ? error.name : typeof error)
  }
}
