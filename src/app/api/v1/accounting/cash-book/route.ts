import { withRlsAuth } from "@/lib/with-rls"
import { readCashBook } from "@/lib/erp/cash-book-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { isDay } from "@/lib/erp/stock-reports"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Kassa kitabı» for a period (ERP card 037; rules D-39, D-40): the days with a document of the cash desk. Without a period — this month. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const today = (await organizationNow(auth.orgId)).slice(0, 10)
  const [from, to] = [query.get("from") ?? `${today.slice(0, 7)}-01`, query.get("to") ?? today]
  if (!isDay(from) || !isDay(to) || from > to) return refuse("REPORT_PERIOD", 400)
  const [book, organizations] = [await readCashBook(auth.orgId, { from, to, legalEntityId: query.get(ORGANIZATION_PARAM) || undefined }), await listLegalEntities(auth.orgId)]
  return ok({ book, today, organizations: organizations.map(({ id, name }) => ({ id, name })) })
}))
