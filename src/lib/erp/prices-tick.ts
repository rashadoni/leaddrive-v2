/**
 * The day of new prices has come (ERP card 047g, rule B-632): the retail ones become the products' own, so the till, the labels and the deals sell at them. It rides the
 * minute of the letters and the night's check; a sale of the warehouse takes a price of its day by itself and does not wait for this.
 */
import { withJobLease } from "@/lib/cron/job-lease"
import { organizationClock } from "@/lib/erp/organization-clock"
import { applyDuePrices } from "@/lib/erp/prices-store"
import { orgFieldsHaveModule } from "@/lib/org-module-check"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"

export interface PricesRun { organizations: number; applied: number; failed: number }
export async function runDuePrices(now: Date): Promise<PricesRun> {
  const run: PricesRun = { organizations: 0, applied: 0, failed: 0 }
  const organizations: { id: string; plan: string | null; addons: unknown; features: unknown; modules: unknown }[] = await prisma.organization.findMany({ where: { isActive: true }, select: { id: true, plan: true, addons: true, features: true, modules: true } })
  for (const org of organizations) {
    if (!orgFieldsHaveModule(org, "warehouse")) continue
    try {
      run.applied += await runWithTenant(org.id, async () => applyDuePrices(org.id, (await organizationClock(org.id))(now).slice(0, 10)))
      run.organizations += 1
    } catch (error) {
      run.failed += 1
      console.error("[erp prices] a company failed", error instanceof Error ? error.name : typeof error)
    }
  }
  return run
}

/** Never throws: it runs after a scheduled route has answered. */
export async function pricesTick(now: Date): Promise<void> {
  try {
    const run = await withJobLease({ name: "erp-prices", ttlMs: 10 * 60_000 }, () => runDuePrices(now))
    if (run.status !== "skipped" && run.value.applied + run.value.failed > 0) console.info("[erp prices] tick", JSON.stringify(run.value))
  } catch (error) {
    console.error("[erp prices] run failed", error instanceof Error ? error.name : typeof error)
  }
}
