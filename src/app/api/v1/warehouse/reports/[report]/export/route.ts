import { withRlsAuth } from "@/lib/with-rls"
import { answer, refuse } from "@/lib/erp/http"
import { reportWords, sheetFile } from "@/lib/erp/report-http"
import { stockSheet } from "@/lib/erp/report-sheet"
import { isStockReport, ofSums } from "@/lib/erp/stock-reports"
import { formStockReport, reportRequest } from "@/lib/erp/stock-reports-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ report: string }> }

/** The same report as an Excel file, in the reader's language (ERP card 019). */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, auth, { params }) => answer(async () => {
  const { report } = await params
  if (!isStockReport(report)) return refuse("REPORT_UNKNOWN", 404)
  const { cost: sums } = rightsOf(auth)
  if (ofSums(report) && !sums) return refuse("SUMS_CLOSED", 403)
  const asked = reportRequest(report, new URL(req.url).searchParams)
  if (!asked) return refuse("REPORT_PERIOD", 400)
  const [formed, words] = [await formStockReport(auth.orgId, report, asked.period, asked.filters, { ...asked.wishes, sums }), await reportWords(req)]
  return sheetFile(stockSheet(formed, words.t, words.locale), `${report}-${asked.period.from ? `${asked.period.from}_` : ""}${asked.period.to}.xlsx`)
}))
