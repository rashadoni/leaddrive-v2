import { withRlsAuth } from "@/lib/with-rls"
import { readChart } from "@/lib/erp/chart-store"
import { readCostFrom } from "@/lib/erp/cost-store"
import { answer, ok } from "@/lib/erp/http"
import { readSavedSettings } from "@/lib/erp/ledger-reports-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { prisma } from "@/lib/prisma"

/** What the reports open with (ERP card 028): today by the organization's clock, the chart to choose an account from, the saved settings. */
export const GET = withRlsAuth("accounting", "read", (_req, auth) => answer(async () => {
  const [now, chart, saved, costFrom] = [await organizationNow(auth.orgId), await readChart(auth.orgId), await readSavedSettings(auth.orgId, auth.userId), await readCostFrom(prisma, auth.orgId)]
  return ok({ today: now.slice(0, 10), accounts: chart, saved, costFrom, maySave: rightsOf(auth).operations })
}))
