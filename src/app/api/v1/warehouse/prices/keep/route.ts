import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { keepBody, mayPrice } from "@/lib/erp/prices-http"
import { keepPrices } from "@/lib/erp/prices-store"

/** «Оставить» (ERP card 047g, rule B-635): dearer goods keep their price on purpose and are not asked about again. */
export const POST = withRlsAuth("warehouse", "write", (req, auth) => answer(async () => {
  mayPrice(auth)
  const body = keepBody.safeParse(await req.json().catch(() => null))
  if (!body.success) return refuse("INVALID", 400)
  return ok({ kept: await keepPrices(auth.orgId, auth.userId, body.data.itemIds) })
}))
