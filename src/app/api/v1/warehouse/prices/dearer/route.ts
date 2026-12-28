import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok } from "@/lib/erp/http"
import { mayPrice } from "@/lib/erp/prices-http"
import { readDearer } from "@/lib/erp/prices-store"

/** «Подорожало» (ERP card 047g, rule B-635): bought dearer, sold at the old price. */
export const GET = withRlsAuth("warehouse", "read", (_req, auth) => answer(async () => {
  mayPrice(auth)
  return ok(await readDearer(auth.orgId))
}))
