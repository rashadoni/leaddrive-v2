import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { customerBody, mayPrice, priceRights } from "@/lib/erp/prices-http"
import { customersOfKind, kindOfCustomer, readKinds, setCustomerKind } from "@/lib/erp/prices-store"

/** Who buys at a kind (`kind`), or at which kind one customer buys (`counterparty`) with the kinds to choose from (ERP card 047g, rule B-634). */
export const GET = withRlsAuth("warehouse", "read", (req, auth) => answer(async () => {
  priceRights(auth)
  const query = req.nextUrl.searchParams, kind = query.get("kind"), counterparty = query.get("counterparty")
  if (kind) return ok({ customers: await customersOfKind(auth.orgId, kind) })
  if (!counterparty) return refuse("INVALID", 400)
  const [kindId, kinds] = await Promise.all([kindOfCustomer(auth.orgId, counterparty), readKinds(auth.orgId)])
  return ok({ kindId, kinds })
}))

/** «Кто покупает по этой цене?»: a customer is put to a kind, or back to the retail price. */
export const PUT = withRlsAuth("warehouse", "write", (req, auth) => answer(async () => {
  mayPrice(auth)
  const body = customerBody.safeParse(await req.json().catch(() => null))
  if (!body.success) return refuse("INVALID", 400)
  await setCustomerKind(auth.orgId, auth.userId, body.data.counterpartyId, body.data.kindId)
  return ok({ kindId: body.data.kindId })
}))
