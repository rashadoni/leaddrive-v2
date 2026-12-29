import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { kindBody, mayPrice } from "@/lib/erp/prices-http"
import { closeKind, updateKind } from "@/lib/erp/prices-store"

type Ctx = { params: Promise<{ id: string }> }

/** How a kind of price is counted and what it is called (ERP card 047g, rule B-631); of the retail one — only the rounding. */
export const PUT = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  mayPrice(auth)
  const body = kindBody.safeParse(await req.json().catch(() => null))
  if (!body.success) return refuse("INVALID", 400)
  await updateKind(auth.orgId, auth.userId, (await params).id, body.data)
  return ok({})
}))

/** The kind is over: its customers buy at the retail price again. */
export const DELETE = withRlsAuth<Ctx>("warehouse", "write", (_req, auth, { params }) => answer(async () => {
  mayPrice(auth)
  await closeKind(auth.orgId, auth.userId, (await params).id)
  return ok({})
}))
