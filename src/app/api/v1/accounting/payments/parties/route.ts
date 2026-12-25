import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { readOwedParties } from "@/lib/erp/payments-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** Whom to pay and who owes us (ERP card 032): the debts of a side by counterparties, or anyone found by a word. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const query = req.nextUrl.searchParams
  const side = query.get("side")
  if (side !== "supplier" && side !== "customer") return refuse("INVALID", 400)
  return ok(await readOwedParties(auth.orgId, side, { ...legalEntityFilter(query), search: query.get("search")?.slice(0, 200) }))
}))
