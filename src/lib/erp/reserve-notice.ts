/**
 * What kept goods say by themselves (ERP card 047f, rules B-626, B-627): in the morning, by the company's clock, whoever promised them hears that the day ends
 * tomorrow; a colleague who lets them go is named at once; an invoice paid while «Счёт оплачен — отложить самому» is on puts its goods aside without a press.
 *
 * Rides `/api/cron/commitment-escalation` after its answer, under a lease of its own.
 */
import { withJobLease } from "@/lib/cron/job-lease"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { organizationClock } from "@/lib/erp/organization-clock"
import { dayAfter } from "@/lib/erp/reserve"
import { openWants } from "@/lib/erp/reserve-take"
import { keepGoods, readKeepSheet, type Released } from "@/lib/erp/reserve-store"
import { toUnits, SCALE } from "@/lib/erp/document-math"
import { createNotification, deliverNotificationPush } from "@/lib/notifications"
import { reserveEndsNotice, reserveReleasedNotice } from "@/lib/notifications/crm-notice-text"
import { RESERVE_ENDS_KIND, RESERVE_NOTICE_ENTITY, RESERVE_RELEASED_KIND } from "@/lib/notifications/erp-reserve-notice"
import { readersLanguages } from "@/lib/notifications/notify-in-language"
import { orgFieldsHaveModule } from "@/lib/org-module-check"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { rememberRoleAccess } from "@/lib/role-access-server"

export const RESERVE_NOTICE_HOURS = { from: 8, to: 11 } as const
/** So many paid invoices a company at a time: the rest is taken by the next tick. */
const PAID_AT_ONCE = 20

async function tell(orgId: string, userId: string, text: { title: string; message: string }, kind: string, entityId: string, key: string): Promise<boolean> {
  const notice = { ...text, type: "warning" as const, entityType: RESERVE_NOTICE_ENTITY, entityId, kind }
  const row = await createNotification({ organizationId: orgId, userId, ...notice, idempotencyKey: key, client: prisma })
  if (!row || !("createdNow" in row) || row.createdNow !== true) return false
  await deliverNotificationPush({ organizationId: orgId, userId, ...notice, notificationId: row.id })
  return true
}

/** Whoever promised the goods, unless it is they who let them go or they work here no more. */
export async function tellReleased(orgId: string, userId: string, id: string, released: Released): Promise<void> {
  if (!released.authorId || released.authorId === userId) return
  try {
    const people: { id: string; name: string | null; isActive: boolean }[] = await prisma.user.findMany({ where: { organizationId: orgId, id: { in: [userId, released.authorId] } }, select: { id: true, name: true, isActive: true } })
    if (!people.find((one) => one.id === released.authorId)?.isActive) return
    const languageOf = await readersLanguages(orgId, [released.authorId]), text = reserveReleasedNotice({ who: people.find((one) => one.id === userId)?.name ?? "", customer: released.counterparty })
    await tell(orgId, released.authorId, text(languageOf(released.authorId)), RESERVE_RELEASED_KIND, id, `erp-reserve-released:v1:${orgId}:${id}`)
  } catch (error) {
    // The goods are free already: a bell that failed does not take that back.
    console.error("[erp reserve] released was not told", error instanceof Error ? error.name : typeof error)
  }
}

/** What ends tomorrow — or today, when it was promised for a day — is said to each person in one row; how many were told. */
export async function tellEnding(orgId: string, today: string): Promise<number> {
  const tomorrow = dayAfter(today, 1)
  const wants = (await openWants(prisma, orgId, today)).filter((want) => want.until <= tomorrow && toUnits(want.left, SCALE.quantity) > 0n)
  if (!wants.length) return 0
  const heads: { id: string; authorId: string; counterpartyId: string; untilOn: Date; toldFor: Date | null }[] = await prisma.erpReservation.findMany({ where: { organizationId: orgId, id: { in: [...new Set(wants.map((want) => want.id))] } }, select: { id: true, authorId: true, counterpartyId: true, untilOn: true, toldFor: true } })
  const fresh = heads.filter((one) => one.toldFor?.getTime() !== one.untilOn.getTime())
  const [people, companies]: [{ id: string }[], { id: string; name: string }[]] = await Promise.all([
    prisma.user.findMany({ where: { organizationId: orgId, id: { in: fresh.map((one) => one.authorId) }, isActive: true }, select: { id: true } }), prisma.company.findMany({ where: { organizationId: orgId, id: { in: fresh.map((one) => one.counterpartyId) } }, select: { id: true, name: true } }),
  ])
  const languageOf = await readersLanguages(orgId, people.map((one) => one.id))
  let told = 0
  for (const { id: userId } of people) {
    const own = fresh.filter((one) => one.authorId === userId), last = own.every((one) => one.untilOn.toISOString().slice(0, 10) === today) ? "today" as const : "tomorrow" as const
    const text = reserveEndsNotice({ customers: [...new Set(own.map((one) => companies.find((company) => company.id === one.counterpartyId)?.name ?? ""))].filter(Boolean), last })
    if (await tell(orgId, userId, text(languageOf(userId)), RESERVE_ENDS_KIND, today, `erp-reserve-ends:v1:${orgId}:${userId}:${today}`)) told += 1
  }
  // Marked after it was said, day by day: a longer day given later is told about again.
  for (const one of fresh) await prisma.erpReservation.updateMany({ where: { organizationId: orgId, id: one.id }, data: { toldFor: one.untilOn } })
  return told
}

/** «Счёт оплачен — отложить самому»: an invoice paid since the switch, with goods in it and neither kept nor shipped yet. */
export async function keepPaid(orgId: string, today: string): Promise<number> {
  const settings = (await prisma.erpPostingSettings.findFirst({ where: { organizationId: orgId }, select: { reserveDays: true, reservePaidSince: true } })) as { reserveDays: number; reservePaidSince: Date | null } | null
  if (!settings?.reservePaidSince) return 0
  const paid = (await prisma.$queryRaw`
    SELECT i."id", COALESCE(i."createdBy", '') AS "author" FROM "invoices" i
     WHERE i."organizationId" = ${orgId} AND i."status" = 'paid' AND i."companyId" IS NOT NULL
       AND EXISTS (SELECT 1 FROM "invoice_payments" p WHERE p."organizationId" = i."organizationId" AND p."invoiceId" = i."id" AND p."createdAt" >= ${settings.reservePaidSince})
       AND EXISTS (SELECT 1 FROM "invoice_items" l JOIN "products" g ON g."organizationId" = i."organizationId" AND g."id" = l."productId" WHERE l."invoiceId" = i."id" AND l."quantity" > 0 AND COALESCE(g."erpKind", 'goods') <> 'services')
       AND NOT EXISTS (SELECT 1 FROM "erp_reservations" r WHERE r."organizationId" = i."organizationId" AND r."invoiceId" = i."id")
       AND NOT EXISTS (SELECT 1 FROM "erp_documents" d WHERE d."organizationId" = i."organizationId" AND d."kind" = 'sale' AND d."state" <> 'marked' AND d."invoiceId" = i."id")
     ORDER BY i."id" LIMIT ${PAID_AT_ONCE}`) as { id: string; author: string }[]
  let kept = 0
  for (const invoice of paid) {
    try {
      const sheet = await readKeepSheet(orgId, "invoice", invoice.id)
      if (!sheet.place || !sheet.lines.length) continue
      await keepGoods(orgId, invoice.author, { source: { kind: "invoice", id: invoice.id }, place: sheet.place, until: dayAfter(today, settings.reserveDays), items: sheet.lines.map((line) => ({ itemId: line.itemId, quantity: line.needed })) })
      kept += 1
    } catch (error) {
      if (!(error instanceof ErpRefusal)) throw error
    }
  }
  return kept
}

export interface ReserveRun { organizations: number; told: number; kept: number; failed: number }
export async function runReserve(now: Date): Promise<ReserveRun> {
  const run: ReserveRun = { organizations: 0, told: 0, kept: 0, failed: 0 }
  const organizations: { id: string; settings: unknown; plan: string | null; addons: unknown; features: unknown; modules: unknown }[] = await prisma.organization.findMany({ where: { isActive: true }, select: { id: true, settings: true, plan: true, addons: true, features: true, modules: true } })
  for (const org of organizations) {
    if (!orgFieldsHaveModule(org, "warehouse")) continue
    try {
      await runWithTenant(org.id, async () => {
        rememberRoleAccess(org.id, org.settings)
        const wall = (await organizationClock(org.id))(now), hour = Number(wall.slice(11, 13))
        run.organizations += 1
        run.kept += await keepPaid(org.id, wall.slice(0, 10))
        if (hour >= RESERVE_NOTICE_HOURS.from && hour < RESERVE_NOTICE_HOURS.to) run.told += await tellEnding(org.id, wall.slice(0, 10))
      })
    } catch (error) {
      run.failed += 1
      console.error("[erp reserve] a company failed", error instanceof Error ? error.name : typeof error)
    }
  }
  return run
}

/** Never throws: it runs after a scheduled route has answered. */
export async function reserveTick(now: Date): Promise<void> {
  try {
    const run = await withJobLease({ name: "erp-reserve", ttlMs: 10 * 60_000 }, () => runReserve(now))
    if (run.status !== "skipped" && run.value.told + run.value.kept + run.value.failed > 0) console.info("[erp reserve] tick", JSON.stringify(run.value))
  } catch (error) {
    console.error("[erp reserve] run failed", error instanceof Error ? error.name : typeof error)
  }
}
