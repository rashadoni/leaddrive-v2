import { withRlsAuth } from "@/lib/with-rls"
import { cashItemSchema } from "@/lib/erp/cash-flow-items"
import { createCashFlowItem, readCashFlowItems } from "@/lib/erp/cash-flow-items-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Статьи движения денежных средств» (ERP card 031, rules A-62, A-63). */
export const GET = withRlsAuth("accounting", "read", (_req, auth) => answer(async () => ok({ items: await readCashFlowItems(auth.orgId), mayWrite: rightsOf(auth).money })))

export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = cashItemSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ item: await createCashFlowItem(orgId, userId, parsed.data) }, 201)
}))
