import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/manufacturing/http"
import { changeOrder, materialView, OrderRefusal, writeEvent } from "@/lib/manufacturing/orders"

type Ctx = { params: Promise<{ id: string; materialId: string }> }

const schema = z.strictObject({ state: z.enum(["have", "buy"]) })

/**
 * «It is here» / «it is missing» — the foreman's mark. CRM counts no stock yet,
 * so this is a person's word, not a balance.
 */
export const PATCH = withRlsAuth("manufacturing", "write", (req, { orgId, userId }, { params }: Ctx) => answer(async () => {
  const { id, materialId } = await params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  await changeOrder(orgId, id, async (tx, order) => {
    if (order.status === "delivered" || order.status === "cancelled") throw new OrderRefusal("CLOSED")
    const row = order.materials.find((material) => material.id === materialId)
    if (!row) throw new OrderRefusal("NOT_FOUND", 404)
    if (materialView(row).state === parsed.data.state) return
    await tx.productionOrderMaterial.update({
      where: { id: materialId },
      // Missing again: the old request is over for this line, the next one will name its own.
      data: { state: parsed.data.state, ...(parsed.data.state === "buy" ? { purchaseRequestItemId: null } : {}) },
    })
    await writeEvent(tx, order, "material", userId, { name: row.name, state: parsed.data.state })
  })
  return ok({ id: materialId })
}))
