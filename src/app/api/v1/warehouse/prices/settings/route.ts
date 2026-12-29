import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { setLossGuard } from "@/lib/erp/prices-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

const asked = z.object({ guard: z.boolean() }).strict()

/** «Не продавать дешевле закупки» (ERP card 047g, rule B-637). */
export const PUT = withRlsAuth("warehouse", "write", (req, auth) => answer(async () => {
  if (!rightsOf(auth).settings) return refuse("FORBIDDEN", 403)
  const body = asked.safeParse(await req.json().catch(() => null))
  if (!body.success) return refuse("INVALID", 400)
  return ok({ guard: await setLossGuard(auth.orgId, auth.userId, body.data.guard) })
}))
