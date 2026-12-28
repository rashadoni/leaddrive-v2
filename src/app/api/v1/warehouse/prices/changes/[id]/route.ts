import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok } from "@/lib/erp/http"
import { mayPrice } from "@/lib/erp/prices-http"
import { cancelChange } from "@/lib/erp/prices-store"

type Ctx = { params: Promise<{ id: string }> }

/** New prices that have not begun are taken back (ERP card 047g, rule B-632). */
export const DELETE = withRlsAuth<Ctx>("warehouse", "write", (_req, auth, { params }) => answer(async () => {
  mayPrice(auth)
  await cancelChange(auth.orgId, auth.userId, (await params).id)
  return ok({})
}))
