import { Prisma } from "@prisma/client"
import { z } from "zod"
import { logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { readerHasModule } from "@/lib/org-module-check"
import { mayManageProduction, maySellFromDeal } from "@/lib/manufacturing/access"
import { answer, ok, refuse } from "@/lib/manufacturing/http"
import { lackOnWarehouse } from "@/lib/manufacturing/on-warehouse"
import { productionNumber, statusFromStages } from "@/lib/manufacturing/order-state"
import { changeOrder, dayDate, dayOf, materialView, OrderRefusal, writeEvent } from "@/lib/manufacturing/orders"
import { round4 } from "@/lib/manufacturing/recipe"
import { workshopContext } from "@/lib/manufacturing/settings"
import { emitPurchaseRequestSubmitted } from "@/lib/procurement/events"
import { nextProcurementSeq, procurementNumber } from "@/lib/procurement/numbering"
import { notifyProcurement, purchasersOf } from "@/lib/procurement/notify"

type Ctx = { params: Promise<{ id: string }> }

const schema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("resolve") }),
  z.strictObject({ action: z.literal("deliver") }),
  z.strictObject({ action: z.literal("undo_deliver") }),
  z.strictObject({ action: z.literal("ask_materials") }),
  z.strictObject({ action: z.literal("cancel"), reason: z.string().trim().min(1).max(300) }),
])

/** An eight-hour day of one pair of hands: how early the materials have to be there. */
const WORK_DAY_MINUTES = 480

/**
 * What a person says about the whole order: the problem is solved, it was handed
 * to the customer, buy what is missing, it is cancelled.
 */
export const POST = withRlsAuth("manufacturing", "read", (req, auth, { params }: Ctx) => answer(async () => {
  const { orgId, userId, role } = auth
  const { id } = await params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const input = parsed.data
  const manage = mayManageProduction(role)

  if (input.action === "ask_materials") {
    if (!manage || !checkPermission(role, "purchase-requests", "write")) return refuse("FORBIDDEN", 403)
    if (!(await readerHasModule(auth, "procurement"))) return refuse("PROCUREMENT_OFF", 403)
    const { today } = await workshopContext(orgId)
    const request = await changeOrder(orgId, id, async (tx, order) => {
      if (order.status === "delivered" || order.status === "cancelled") throw new OrderRefusal("CLOSED")
      // What lies on the warehouse is not asked for; of what is short — only what is missing there (ERP card 047a).
      const lack = await lackOnWarehouse(tx, orgId, [order])
      const missing = order.materials.map(materialView).filter((material) => material.state === "buy" && lack.get(material.id) !== 0).map((material) => ({ ...material, needed: lack.get(material.id) ?? material.needed }))
      if (missing.length === 0) throw new OrderRefusal("NOTHING_TO_BUY")
      const days = Math.ceil(order.stages.reduce((sum, stage) => sum + stage.plannedMinutes, 0) / WORK_DAY_MINUTES)
      const latest = dayOf(new Date(order.dueDate.getTime() - days * 86_400_000))
      const number = productionNumber(order.seq)
      const seq = await nextProcurementSeq(tx, orgId, "request")
      const created = await tx.purchaseRequest.create({
        data: {
          organizationId: orgId, seq, dealId: order.dealId, title: `${order.name} · ${number}`,
          status: "submitted", submittedAt: new Date(), neededBy: dayDate(latest > today ? latest : today), requestedById: userId,
        },
        select: { id: true, seq: true, title: true },
      })
      for (const [index, material] of missing.entries()) {
        const item = await tx.purchaseRequestItem.create({
          data: { organizationId: orgId, requestId: created.id, name: material.name, quantity: new Prisma.Decimal(Math.max(0.0001, round4(material.needed))), unit: material.unit, sortOrder: index },
          select: { id: true },
        })
        await tx.productionOrderMaterial.update({ where: { id: material.id }, data: { state: "asked", purchaseRequestItemId: item.id } })
      }
      await writeEvent(tx, order, "materials_asked", userId, { request: procurementNumber("request", created.seq), count: missing.length })
      return created
    })
    const number = procurementNumber("request", request.seq)
    logAudit(orgId, "create", "purchase_request", request.id, number, { newValue: { productionOrderId: id }, userId })
    await notifyProcurement({
      orgId, actorId: userId, entityType: "purchase_request", entityId: request.id,
      recipients: await purchasersOf(orgId), event: { kind: "request.submitted", number, title: request.title },
    })
    await emitPurchaseRequestSubmitted(orgId, request.id)
    return ok({ request: { id: request.id, number } }, 201)
  }

  const seq = await changeOrder(orgId, id, async (tx, order) => {
    if (input.action === "deliver") {
      if (!manage && !(order.dealId && maySellFromDeal(role))) throw new OrderRefusal("FORBIDDEN", 403)
      if (order.status !== "ready") throw new OrderRefusal("NOT_READY")
      await tx.productionOrder.update({ where: { id }, data: { status: "delivered", deliveredAt: new Date() } })
      await writeEvent(tx, order, "delivered", userId)
      return order.seq
    }
    if (!manage) throw new OrderRefusal("FORBIDDEN", 403)
    if (input.action === "undo_deliver") {
      if (order.status !== "delivered") throw new OrderRefusal("NOT_DELIVERED")
      await tx.productionOrder.update({ where: { id }, data: { status: statusFromStages(order.stages), deliveredAt: null } })
      await writeEvent(tx, order, "reopened", userId)
      return order.seq
    }
    if (order.status === "delivered" || order.status === "cancelled") throw new OrderRefusal("CLOSED")
    if (input.action === "resolve") {
      if (!order.problem) throw new OrderRefusal("NO_PROBLEM")
      await tx.productionOrder.update({ where: { id }, data: { problem: null, problemNote: null, problemStageId: null, problemAt: null } })
      await writeEvent(tx, order, "resolved", userId, { problem: order.problem })
      return order.seq
    }
    await tx.productionOrder.update({
      where: { id },
      data: { status: "cancelled", cancelReason: input.reason, problem: null, problemNote: null, problemStageId: null, problemAt: null },
    })
    await writeEvent(tx, order, "cancelled", userId, { reason: input.reason })
    return order.seq
  })
  logAudit(orgId, "update", "production_order", id, productionNumber(seq), { newValue: input, userId })
  return ok({ id })
}))
