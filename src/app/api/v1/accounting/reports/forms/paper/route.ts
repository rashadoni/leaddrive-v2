import { withRlsAuth } from "@/lib/with-rls"
import { formsAsked } from "@/lib/erp/forms-request"
import { formPdf } from "@/lib/erp/forms-pdf"
import { readForms } from "@/lib/erp/forms-store"
import { answer, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { pdfResponseHeaders } from "@/lib/pdf/response-headers"

/** One of the two reports on the official sheet, always in Azerbaijani (ERP card 047o, rule D-16.8). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const { month, entity } = await formsAsked(req, auth.orgId)
  if (!entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  const form = req.nextUrl.searchParams.get("form") === "profit" ? "profit" : "balance", view = await readForms(auth.orgId, entity.id, month)
  return new Response(Buffer.from(formPdf(view, form, req.nextUrl.searchParams.get("by") === "nature")), { headers: pdfResponseHeaders(`${form === "profit" ? "Mənfəət və zərər" : "Balans"} ${view.day}.pdf`, false) })
}))
