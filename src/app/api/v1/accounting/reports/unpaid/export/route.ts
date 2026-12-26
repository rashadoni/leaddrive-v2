import { withRlsAuth } from "@/lib/with-rls"
import { readUnpaidInvoices } from "@/lib/erp/debt-reports-store"
import { unpaidSheet } from "@/lib/erp/debt-sheets"
import { answer, refuse } from "@/lib/erp/http"
import { reportWords, sheetFile } from "@/lib/erp/report-http"
import { invoicesOpen } from "@/lib/erp/sale-invoice-store"

/** The same list as an Excel file, in the reader's language. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!(await invoicesOpen(auth))) return refuse("INVOICES_CLOSED", 403)
  const [report, { t }] = [await readUnpaidInvoices(auth.orgId, req.nextUrl.searchParams.get("counterparty") ?? ""), await reportWords(req)]
  return sheetFile(unpaidSheet(report, t), `unpaid_${report.today}.xlsx`)
}))
