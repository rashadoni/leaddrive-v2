import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { listWages } from "@/lib/erp/wages-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Зарплата»: the months written by «Кадры» and what of each is still to be paid (ERP card 047d, rules D-11.1–D-11.9). Sums of units: names and salaries are not here. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  return ok({ ...(await listWages(auth.orgId, legalEntityFilter(req.nextUrl.searchParams).legalEntityId)), mayPay: rightsOf(auth).money })
}))
