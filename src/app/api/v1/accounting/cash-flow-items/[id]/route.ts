import { withRlsAuth } from "@/lib/with-rls"
import { cashItemPatchSchema } from "@/lib/erp/cash-flow-items"
import { deleteCashFlowItem, updateCashFlowItem } from "@/lib/erp/cash-flow-items-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type RouteContext = { params: Promise<{ id: string }> }

export const PATCH = withRlsAuth<RouteContext>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = cashItemPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ item: await updateCashFlowItem(orgId, userId, (await params).id, parsed.data) })
}))

/** A person's own article that no payment names; the program's stay (rule A-63). */
export const DELETE = withRlsAuth<RouteContext>("accounting", "write", (_req, { orgId, userId }, { params }) => answer(async () => {
  await deleteCashFlowItem(orgId, userId, (await params).id)
  return ok({ deleted: true })
}))
