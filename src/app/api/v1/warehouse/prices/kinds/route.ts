import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { kindBody, mayPrice } from "@/lib/erp/prices-http"
import { createKind } from "@/lib/erp/prices-store"

/** «Новый вид цены» (ERP card 047g, rule B-631). */
export const POST = withRlsAuth("warehouse", "write", (req, auth) => answer(async () => {
  mayPrice(auth)
  const body = kindBody.safeParse(await req.json().catch(() => null))
  if (!body.success) return refuse("INVALID", 400)
  return ok({ id: await createKind(auth.orgId, auth.userId, body.data) }, 201)
}))
