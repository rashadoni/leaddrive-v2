import { withRlsAuth } from "@/lib/with-rls"
import { documentAccounts, kindsOfItems, readCostChoice, readPolicyChoice } from "@/lib/erp/account-rules-store"
import { namesAccount } from "@/lib/erp/account-rules"
import { answer, ok, refuse } from "@/lib/erp/http"

/** So many goods in one question: their ids stand in the address. */
const ITEMS = 100

/**
 * The accounts a document of this organization and day takes (ERP card 023, rule A-46): by the kind of the item and for
 * the settlements. `items` — which kind each of these goods is; `costs=<kind>` — what the account may
 * be that a document of this kind names itself: «Счёт затрат», «Счёт расходов», «Счёт доходов» (rules A-46a, B-444, B-454); `costs=services`, `costs=1` — of a
 * service and of a requisition, with the usual one from the organization's policy (rule A-46b).
 */
export const GET = withRlsAuth("accounting", "read", (req, { orgId }) => answer(async () => {
  const query = req.nextUrl.searchParams
  const day = (query.get("day") ?? "").slice(0, 10)
  const items = [...new Set((query.get("items") ?? "").split(",").filter(Boolean))]
  const naming = query.get("costs") ?? ""
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || items.length > ITEMS) return refuse("INVALID", 400)
  const [accounts, kinds, costs] = await Promise.all([
    documentAccounts(orgId, query.get("organization") ?? "", day), kindsOfItems(orgId, items), naming === "1" || naming === "requisition" ? readPolicyChoice(orgId, "requisition", query.get("organization") ?? "", day) : naming === "services" ? readPolicyChoice(orgId, "services", query.get("organization") ?? "", day) : namesAccount(naming) ? readCostChoice(orgId, naming) : null,
  ])
  return ok({ ...accounts, items: kinds, costs })
}))
