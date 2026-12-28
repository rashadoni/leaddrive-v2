import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { bookReportOf } from "@/lib/erp/month-checks-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Сверка данных оперативного и бухгалтерского учета» (ERP card 045, rules D-5.10.7, D-5.10.8): the books of goods, money and debts beside the entries. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  return ok({ ...(await bookReportOf(auth.orgId, req.nextUrl.searchParams)), today: (await organizationNow(auth.orgId)).slice(0, 10), organizations: (await listLegalEntities(auth.orgId)).map(({ id, name }) => ({ id, name })) })
}))
