import { withRlsAuth } from "@/lib/with-rls"
import { bookCheckSheet, readBookChoice } from "@/lib/erp/book-check-sheet"
import { answer, refuse } from "@/lib/erp/http"
import { bookReportOf } from "@/lib/erp/month-checks-store"
import { reportWords, sheetFile } from "@/lib/erp/report-http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** The same report as an Excel file, in the reader's language. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const [report, { t, locale }] = [await bookReportOf(auth.orgId, req.nextUrl.searchParams), await reportWords(req)]
  return sheetFile(bookCheckSheet(report, readBookChoice(req.nextUrl.searchParams), t, locale), `books_${report.from}_${report.to}.xlsx`)
}))
