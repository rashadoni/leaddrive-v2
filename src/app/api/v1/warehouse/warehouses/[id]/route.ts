import { withRlsAuth } from "@/lib/with-rls"
import { warehousePatchSchema } from "@/lib/erp/warehouses"
import { readWarehouse, removeWarehouse, updateWarehouse } from "@/lib/erp/warehouses-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rights } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

/** The card of a warehouse with the history of who is in charge. */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (_req, { orgId, role, erpProfile }, { params }) => answer(async () =>
  ok({ warehouse: await readWarehouse(orgId, (await params).id), mayWrite: rights({ orgId, role, erpProfile }).mayWrite })))

export const PATCH = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = warehousePatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ warehouse: await updateWarehouse(orgId, userId, (await params).id, parsed.data) })
}))

/** Any warehouse but the last one. */
export const DELETE = withRlsAuth<Ctx>("warehouse", "write", (_req, { orgId, userId }, { params }) => answer(async () => {
  await removeWarehouse(orgId, userId, (await params).id)
  return ok({ removed: true })
}))
