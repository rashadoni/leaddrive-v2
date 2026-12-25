import { withRlsAuth } from "@/lib/with-rls"
import { readContracts } from "@/lib/erp/contracts-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { fillAct } from "@/lib/erp/reconciliation-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** «Заполнить» of an act (ERP card 036, rule R-07): the balance before the period and what moved it, by a contract, by one side of the settlements, or by everything. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const legalEntityId = query.get("organization") ?? "", counterpartyId = query.get("counterparty") ?? "", dateFrom = query.get("from") ?? "", dateTo = query.get("to") ?? "", side = query.get("side")
  if (!legalEntityId || !counterpartyId || !DAY.test(dateFrom) || !DAY.test(dateTo) || dateFrom > dateTo || (side && side !== "customer" && side !== "supplier")) return refuse("INVALID", 400)
  const [filled, contracts] = await Promise.all([
    fillAct(auth.orgId, { legalEntityId, counterpartyId, dateFrom, dateTo, contractId: query.get("contract") || null, side: (side || null) as "customer" | "supplier" | null }),
    readContracts(auth.orgId, { legalEntityId, counterpartyId }),
  ])
  return ok({ ...filled, contracts })
}))
