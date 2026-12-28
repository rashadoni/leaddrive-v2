import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { readMonthOpening } from "@/lib/erp/month-open"
import { organizationNow } from "@/lib/erp/organization-clock"
import { MONTH } from "@/lib/erp/vat-offset"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** What opening a closed month means before it is opened (ERP card 047, rules D-6.8, D-6.10, D-6.12). Opening it — `POST /accounting/month`. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const month = req.nextUrl.searchParams.get("month") ?? ""
  if (!MONTH.test(month)) return refuse("INVALID", 400)
  const [legalEntities, now] = [await listLegalEntities(auth.orgId), await organizationNow(auth.orgId)]
  const asked = req.nextUrl.searchParams.get("organization")
  const entity = asked ? legalEntities.find((one) => one.id === asked) : legalEntities[0]
  if (!entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  return ok({ now, legalEntityId: entity.id, legalEntityName: entity.name, mayOpen: rightsOf(auth).settings, opening: await readMonthOpening(auth.orgId, entity, month) })
}))
