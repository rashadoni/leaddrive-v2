import { withRlsAuth } from "@/lib/with-rls"
import { answer, refuse } from "@/lib/erp/http"
import { isAccountReport } from "@/lib/erp/ledger-reports"
import { formLedgerReport, ledgerRequest } from "@/lib/erp/ledger-reports-store"
import { ledgerSheet } from "@/lib/erp/ledger-sheet"
import { reportWords, sheetFile } from "@/lib/erp/report-http"

type Ctx = { params: Promise<{ report: string }> }

/** The same report as an Excel file, in the reader's language. */
export const GET = withRlsAuth<Ctx>("accounting", "read", (req, { orgId }, { params }) => answer(async () => {
  const { report } = await params
  if (!isAccountReport(report)) return refuse("REPORT_UNKNOWN", 404)
  const asked = ledgerRequest(new URL(req.url).searchParams)
  if (!asked) return refuse("REPORT_PERIOD", 400)
  const [formed, words] = [await formLedgerReport(orgId, report, asked), await reportWords(req)]
  return sheetFile(ledgerSheet(formed, words.ledger, words.locale), `${[report, asked.settings.account, asked.period.from, asked.period.to].filter(Boolean).join("_")}.xlsx`)
}))
