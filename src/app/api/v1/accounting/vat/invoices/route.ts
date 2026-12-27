import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { pickInvoices } from "@/lib/erp/vat-offset-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Добавить» (ERP card 039, rule P-07): the invoices a line can be of, by the supplier or the number. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const legalEntityId = query.get("organization") ?? "", on = query.get("on") ?? ""
  if (!legalEntityId || !/^\d{4}-\d{2}-\d{2}$/.test(on) || Number.isNaN(Date.parse(on))) return refuse("INVALID", 400)
  return ok({ rows: await pickInvoices(auth.orgId, { legalEntityId, on, text: (query.get("q") ?? "").slice(0, 100) }) })
}))
