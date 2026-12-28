import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { mayPrice, previewBody } from "@/lib/erp/prices-http"
import { previewChange } from "@/lib/erp/prices-store"

/** «Вот что выйдет» (ERP card 047g, rule B-633): nothing is written; the rows shown are the ones the press sends. */
export const POST = withRlsAuth("warehouse", "write", (req, auth) => answer(async () => {
  const may = mayPrice(auth)
  const body = previewBody.safeParse(await req.json().catch(() => null))
  if (!body.success) return refuse("INVALID", 400)
  return ok({ rows: await previewChange(auth.orgId, body.data, may.seesCost) })
}))
