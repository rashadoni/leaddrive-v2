import { withRlsAuth } from "@/lib/with-rls"
import { warehouseSchema } from "@/lib/erp/warehouses"
import { createWarehouse, readWarehouses } from "@/lib/erp/warehouses-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rights } from "@/lib/erp/warehouse-rights"

/** «Склады» (ERP card 013): the company's warehouses and the person's own main one. */
export const GET = withRlsAuth("warehouse", "read", (_req, { orgId, userId, role, erpProfile }) => answer(async () =>
  ok({ ...(await readWarehouses(orgId, userId)), mayWrite: rights({ orgId, role, erpProfile }).mayWrite })))

export const POST = withRlsAuth("warehouse", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = warehouseSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ warehouse: await createWarehouse(orgId, userId, parsed.data) }, 201)
}))
