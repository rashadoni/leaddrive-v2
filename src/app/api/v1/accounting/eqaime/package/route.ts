import { withRlsAuth } from "@/lib/with-rls"
import { listForPackage } from "@/lib/erp/eqaime-package-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { rightsOf } from "@/lib/erp/warehouse-rights"

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** «Выгрузка накладных» (ERP card 036, rule E-10): the sales of an organization in a period, each with what it lacks for the package. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).salePrices) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const today = (await organizationNow(auth.orgId)).slice(0, 10)
  const from = query.get("from") || `${today.slice(0, 8)}01`, to = query.get("to") || today
  if (!DAY.test(from) || !DAY.test(to) || from > to) return refuse("REPORT_PERIOD", 400)
  const entities = await listLegalEntities(auth.orgId)
  const legalEntityId = query.get("organization") || (entities.length === 1 ? entities[0].id : "")
  const list = legalEntityId ? await listForPackage(auth.orgId, { legalEntityId, from, to }) : { sales: [], numbered: 0, more: false }
  return ok({ ...list, from, to, today, legalEntityId, legalEntities: entities.map(({ id, name, voen }) => ({ id, name, voen })) })
}))
