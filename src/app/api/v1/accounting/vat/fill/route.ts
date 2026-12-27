import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { fillOffset } from "@/lib/erp/vat-offset-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Заполнить» — «Doldurmaq» — on «Дата остатков» (ERP card 039, rules P-04, P-07): it works in a posted document too. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const legalEntityId = query.get("organization") ?? "", on = query.get("on") ?? ""
  if (!legalEntityId || !/^\d{4}-\d{2}-\d{2}$/.test(on) || Number.isNaN(Date.parse(on))) return refuse("INVALID", 400)
  return ok({ rows: await fillOffset(auth.orgId, { legalEntityId, on }) })
}))
