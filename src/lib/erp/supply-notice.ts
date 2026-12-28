/**
 * «Скажем, когда останется 25» (ERP card 047c, rule B-610): in the morning, by the company's clock, whoever keeps the warehouse is told what has to be ordered.
 * An item is told about once; when it is ordered or there is enough of it again, the word is taken back and the next time is a new one.
 *
 * Rides `/api/cron/commitment-escalation` after its answer, under a lease of its own.
 */
import { withJobLease } from "@/lib/cron/job-lease"
import { effectiveProfile, erpRights } from "@/lib/erp/access"
import { organizationClock } from "@/lib/erp/organization-clock"
import { readSupply, type SupplyItem } from "@/lib/erp/supply-store"
import { createNotification, deliverNotificationPush } from "@/lib/notifications"
import { supplyOrderNotice } from "@/lib/notifications/crm-notice-text"
import { SUPPLY_NOTICE_ENTITY, SUPPLY_ORDER_KIND } from "@/lib/notifications/erp-supply-notice"
import { readersLanguages } from "@/lib/notifications/notify-in-language"
import { orgFieldsHaveModule } from "@/lib/org-module-check"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { orgRoleAccess, rememberRoleAccess } from "@/lib/role-access-server"

/** The hours it is said in; three ticks, one a full hour, so that a stopped server does not lose the day. */
export const SUPPLY_NOTICE_HOURS = { from: 8, to: 11 } as const
export interface SupplyMorning { organizations: number; told: number; failed: number }
interface Org { id: string; settings: unknown; plan: string | null; addons: unknown; features: unknown; modules: unknown }

/** The storekeeper; where nobody was given that work — whoever writes the documents of the warehouse. */
async function keepers(orgId: string): Promise<string[]> {
  const people: { id: string; role: string; erpProfile: string | null }[] = await prisma.user.findMany({ where: { organizationId: orgId, isActive: true, platformSupport: false, role: { not: "reviewer" } }, select: { id: true, role: true, erpProfile: true } })
  const named = people.filter((one) => effectiveProfile(one.role, one.erpProfile) === "storekeeper")
  return (named.length ? named : people.filter((one) => { const may = erpRights(one, orgRoleAccess(orgId)); return may.stock && may.reads.warehouse })).map((one) => one.id)
}

/** What was not said yet is said in one row, whatever number of goods it is; how many people were told. */
export async function tellSupply(orgId: string): Promise<number> {
  const { items, today } = await readSupply(orgId, {}, false)
  const said = new Set(((await prisma.erpItemSupply.findMany({ where: { organizationId: orgId, toldAt: { not: null } }, select: { itemId: true } })) as { itemId: string }[]).map((one) => one.itemId))
  const now = items.filter((one) => one.group === "now"), waits = new Set(now.map((one) => one.id))
  const over = [...said].filter((id) => !waits.has(id)), fresh = now.filter((one) => !said.has(one.id)).sort((a: SupplyItem, b: SupplyItem) => b.empty - a.empty || a.left - b.left || a.name.localeCompare(b.name, "az"))
  if (over.length) await prisma.erpItemSupply.updateMany({ where: { organizationId: orgId, itemId: { in: over } }, data: { toldAt: null } })
  if (!fresh.length) return 0
  const people = await keepers(orgId)
  if (!people.length) return 0
  const languageOf = await readersLanguages(orgId, people), text = supplyOrderNotice({ count: fresh.length, names: fresh.map((one) => one.name) })
  let told = 0
  for (const userId of people) {
    const notice = { ...text(languageOf(userId)), type: "warning" as const, entityType: SUPPLY_NOTICE_ENTITY, entityId: today, kind: SUPPLY_ORDER_KIND }
    const row = await createNotification({ organizationId: orgId, userId, ...notice, idempotencyKey: `erp-supply:v1:${orgId}:${today}`, client: prisma })
    if (!row || !("createdNow" in row) || row.createdNow !== true) continue
    told += 1
    await deliverNotificationPush({ organizationId: orgId, userId, ...notice, notificationId: row.id })
  }
  // Marked after it was said: a tick cut in between says the same row again under the same key, and nothing is lost.
  for (const { id: itemId } of fresh) await prisma.erpItemSupply.upsert({ where: { organizationId_itemId: { organizationId: orgId, itemId } }, create: { organizationId: orgId, itemId, toldAt: new Date() }, update: { toldAt: new Date() } })
  return told
}

export async function runSupplyMornings(now: Date): Promise<SupplyMorning> {
  const run: SupplyMorning = { organizations: 0, told: 0, failed: 0 }
  // The tables of the books answer one company at a time, by its own name (even past the policy): who has goods is asked inside.
  const organizations: Org[] = await prisma.organization.findMany({ where: { isActive: true }, select: { id: true, settings: true, plan: true, addons: true, features: true, modules: true } })
  for (const org of organizations) {
    if (!orgFieldsHaveModule(org, "warehouse")) continue
    try {
      await runWithTenant(org.id, async () => {
        const hour = Number((await organizationClock(org.id))(now).slice(11, 13))
        if (hour < SUPPLY_NOTICE_HOURS.from || hour >= SUPPLY_NOTICE_HOURS.to) return
        if (!(await prisma.whBalance.findFirst({ where: { organizationId: org.id, quantity: { not: 0 } }, select: { itemId: true } }))) return
        rememberRoleAccess(org.id, org.settings)
        run.organizations += 1
        run.told += await tellSupply(org.id)
      })
    } catch (error) {
      run.failed += 1
      console.error("[erp supply] morning of a company failed", error instanceof Error ? error.name : typeof error)
    }
  }
  return run
}

/** Never throws: it runs after a scheduled route has answered. Only the first tick of an hour counts the goods. */
export async function supplyNoticeTick(now: Date): Promise<void> {
  if (now.getUTCMinutes() >= 10) return
  try {
    const run = await withJobLease({ name: "erp-supply-notice", ttlMs: 10 * 60_000 }, () => runSupplyMornings(now))
    if (run.status !== "skipped" && run.value.told + run.value.failed > 0) console.info("[erp supply] morning", JSON.stringify(run.value))
  } catch (error) {
    console.error("[erp supply] morning run failed", error instanceof Error ? error.name : typeof error)
  }
}
