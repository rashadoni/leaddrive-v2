import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { isAccountReport } from "@/lib/erp/ledger-reports"
import { formLedgerReport, ledgerRequest } from "@/lib/erp/ledger-reports-store"

type Ctx = { params: Promise<{ report: string }> }

/** A standard report of the accountant (ERP card 028, rules D-7.1–D-7.7), formed for the period and the settings in the address. */
export const GET = withRlsAuth<Ctx>("accounting", "read", (req, { orgId }, { params }) => answer(async () => {
  const { report } = await params
  if (!isAccountReport(report)) return refuse("REPORT_UNKNOWN", 404)
  const asked = ledgerRequest(new URL(req.url).searchParams)
  if (!asked) return refuse("REPORT_PERIOD", 400)
  return ok({ report: await formLedgerReport(orgId, report, asked) })
}))
