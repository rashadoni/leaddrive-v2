import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { readBookCheck } from "@/lib/erp/month-checks-store"
import { countNotReflected } from "@/lib/erp/reflection-store"
import { isDay } from "@/lib/erp/stock-reports"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Сверка данных оперативного и бухгалтерского учета» (ERP card 045, rules D-5.10.7, D-5.10.8): the books of goods, money and debts beside the entries. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams, from = query.get("from") ?? "", to = query.get("to") ?? ""
  if (!isDay(from) || !isDay(to) || from > to) return refuse("INVALID", 400, { field: "from" })
  const entity = (await listLegalEntities(auth.orgId)).find((one) => one.id === query.get("organization"))
  if (!entity) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  return ok({ rows: await readBookCheck(auth.orgId, entity, { from, to }), notReflected: await countNotReflected(auth.orgId) })
}))
