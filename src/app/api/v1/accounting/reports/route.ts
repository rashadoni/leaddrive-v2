import { withRlsAuth } from "@/lib/with-rls"
import { readChart } from "@/lib/erp/chart-store"
import { readPinnedUntil } from "@/lib/erp/change-ban-store"
import { readCostFrom } from "@/lib/erp/cost-store"
import { answer, ok } from "@/lib/erp/http"
import { readSavedSettings } from "@/lib/erp/ledger-reports-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { prisma } from "@/lib/prisma"

/** What the reports open with (ERP card 028): today by the organization's clock, the chart and the organizations to choose from, the saved settings. */
export const GET = withRlsAuth("accounting", "read", (_req, auth) => answer(async () => {
  const [now, accounts, saved, costFrom, organizations] = [
    await organizationNow(auth.orgId), await readChart(auth.orgId), await readSavedSettings(auth.orgId, auth.userId), await readCostFrom(prisma, auth.orgId),
    await prisma.erpLegalEntity.findMany({ where: { organizationId: auth.orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]
  // Up to which day the figures of each do not change any more (card 046, rule D-7.10).
  const pinned = Object.fromEntries(await Promise.all((organizations as { id: string }[]).map(async ({ id }) => [id, await readPinnedUntil(auth.orgId, id)] as const)))
  return ok({ today: now.slice(0, 10), pinned, accounts, organizations, saved, costFrom, maySave: rightsOf(auth).operations })
}))
