import { withRlsAuth } from "@/lib/with-rls"
import { cashBookName } from "@/lib/erp/cash-book"
import { cashBookPdf } from "@/lib/erp/cash-book-pdf"
import { readCashBook } from "@/lib/erp/cash-book-store"
import { answer, refuse } from "@/lib/erp/http"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { isDay } from "@/lib/erp/stock-reports"
import { isPrintLanguage } from "@/lib/erp/sum-words"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"

/** The sheets of the cash book as PDF, every day in two copies, in the language chosen for the paper (`?lang=az|ru`). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const [from, to, language] = [query.get("from") ?? "", query.get("to") ?? "", query.get("lang") ?? "az"]
  if (!isDay(from) || !isDay(to) || from > to) return refuse("REPORT_PERIOD", 400)
  if (!isPrintLanguage(language)) return refuse("INVALID", 400)
  const book = await readCashBook(auth.orgId, { from, to, legalEntityId: query.get(ORGANIZATION_PARAM) || undefined })
  if (!book.days.length) return refuse("CASH_BOOK_EMPTY", 409)
  return new Response(Buffer.from(cashBookPdf(book, language)), { headers: pdfResponseHeaders(`${cashBookName(language)} ${from} ${to}.pdf`, false) })
}))
