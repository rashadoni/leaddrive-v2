import { withRlsAuth } from "@/lib/with-rls"
import { chooseMainWarehouse } from "@/lib/erp/warehouses-store"
import { answer, ok } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string }> }

/** «Əsas olaraq istifadə et»: the person's own setting, so reading the warehouses is enough to make it. */
export const POST = withRlsAuth<Ctx>("warehouse", "read", (_req, { orgId, userId }, { params }) => answer(async () => {
  await chooseMainWarehouse(orgId, userId, (await params).id)
  return ok({ mainId: (await params).id })
}))
