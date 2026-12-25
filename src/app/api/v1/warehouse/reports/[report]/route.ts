import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { organizationNow } from "@/lib/erp/organization-clock"
import { defaultPeriod, isStockReport, ofSums } from "@/lib/erp/stock-reports"
import { formStockReport, reportRequest } from "@/lib/erp/stock-reports-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ report: string }> }

/**
 * A report of the warehouse (ERP cards 019, 028): with a period in the address — formed; without one — the period it
 * opens with, by the organization's clock. What is of sums is for whoever sees them; the others get the quantities.
 */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, auth, { params }) => answer(async () => {
  const { report } = await params
  if (!isStockReport(report)) return refuse("REPORT_UNKNOWN", 404)
  const { cost: sums } = rightsOf(auth)
  if (ofSums(report) && !sums) return refuse("SUMS_CLOSED", 403)
  const query = new URL(req.url).searchParams
  if (!query.has("to") && !query.has("date")) return ok({ period: defaultPeriod(report, (await organizationNow(auth.orgId)).slice(0, 10)) })
  const asked = reportRequest(report, query)
  if (!asked) return refuse("REPORT_PERIOD", 400)
  return ok({ report: await formStockReport(auth.orgId, report, asked.period, asked.filters, { ...asked.wishes, sums }) })
}))
