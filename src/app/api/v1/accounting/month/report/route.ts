import { withRlsAuth } from "@/lib/with-rls"
import { answer, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { monthReportPdf } from "@/lib/erp/month-close-pdf"
import { readMonthClose } from "@/lib/erp/month-close-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { MONTH } from "@/lib/erp/vat-offset"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"

/** «Отчет о выполнении операций» on paper (ERP card 044, rule D-7.17): four lists; nothing is changed by it. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const entity = (await listLegalEntities(auth.orgId)).find((one) => one.id === query.get("organization"))
  if (!entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  const month = query.get("month") ?? ""
  if (!MONTH.test(month)) return refuse("INVALID", 400, { field: "month" })
  const chosen = req.cookies.get("NEXT_LOCALE")?.value
  const { title, bytes } = monthReportPdf(await readMonthClose(auth.orgId, entity, month), (await organizationNow(auth.orgId)).slice(0, 10), chosen === "ru" || chosen === "en" ? chosen : "az")
  return new Response(Buffer.from(bytes), { headers: pdfResponseHeaders(`${title}.pdf`, false) })
}))
