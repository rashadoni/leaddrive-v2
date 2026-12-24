import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { organizationNow } from "@/lib/erp/organization-clock"
import { defaultPeriod, isStockReport } from "@/lib/erp/stock-reports"
import { formStockReport, reportRequest } from "@/lib/erp/stock-reports-store"

type Ctx = { params: Promise<{ report: string }> }

/**
 * A report of the warehouse (ERP card 019): with a period in the address — formed; without one — the period it opens
 * with, by the organization's clock.
 */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, { orgId }, { params }) => answer(async () => {
  const { report } = await params
  if (!isStockReport(report)) return refuse("REPORT_UNKNOWN", 404)
  const query = new URL(req.url).searchParams
  if (!query.has("to") && !query.has("date")) return ok({ period: defaultPeriod(report, (await organizationNow(orgId)).slice(0, 10)) })
  const asked = reportRequest(report, query)
  if (!asked) return refuse("REPORT_PERIOD", 400)
  return ok({ report: await formStockReport(orgId, report, asked.period, asked.filters, asked.detail) })
}))
