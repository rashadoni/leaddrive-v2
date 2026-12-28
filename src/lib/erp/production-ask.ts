/**
 * A request to «Закупки» for what the workshop is short of (ERP card 047a, rule B-499b): only what is missing, not the whole need — the rest is on the
 * warehouse already. A material of an order remembers the request, as when the foreman asks from the order's own card.
 */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { inTransaction } from "@/lib/erp/document-writes"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { productionNumber } from "@/lib/manufacturing/order-state"
import { emitPurchaseRequestSubmitted } from "@/lib/procurement/events"
import { nextProcurementSeq, procurementNumber } from "@/lib/procurement/numbering"
import { notifyProcurement, purchasersOf } from "@/lib/procurement/notify"

export interface AskedLine { itemId: string; quantity: string }
export async function askPurchasing(orgId: string, userId: string, asked: { orderId?: string; title: string; lines: readonly AskedLine[] }): Promise<{ id: string; number: string }> {
  const [items, order, now] = await Promise.all([
    prisma.product.findMany({ where: { organizationId: orgId, id: { in: asked.lines.map((one) => one.itemId) } }, select: { id: true, name: true, unit: true } }) as Promise<{ id: string; name: string; unit: string | null }[]>,
    (asked.orderId ? prisma.productionOrder.findFirst({ where: { organizationId: orgId, id: asked.orderId }, select: { id: true, seq: true, name: true, dealId: true, dueDate: true, materials: { select: { id: true, productId: true } } } }) : null) as Promise<{ id: string; seq: number; name: string; dealId: string | null; dueDate: Date; materials: { id: string; productId: string | null }[] } | null> | null,
    organizationNow(orgId),
  ])
  if (asked.orderId && !order) throw new ErpRefusal("PRODUCTION_ORDER_NOT_FOUND", 404, { field: "orderId" })
  if (asked.lines.some((one) => !items.some((item) => item.id === one.itemId))) throw new ErpRefusal("ITEM_NOT_FOUND", 404, { field: "lines" })
  const today = new Date(`${now.slice(0, 10)}T00:00:00.000Z`)
  const title = order ? `${order.name} · ${productionNumber(order.seq)}` : asked.title
  const request = await inTransaction(async (tx) => {
    const created: { id: string; seq: number } = await tx.purchaseRequest.create({
      data: { organizationId: orgId, seq: await nextProcurementSeq(tx, orgId, "request"), dealId: order?.dealId ?? null, title, status: "submitted", submittedAt: new Date(), neededBy: order && order.dueDate > today ? order.dueDate : today, requestedById: userId }, select: { id: true, seq: true },
    })
    for (const [index, line] of asked.lines.entries()) {
      const item = items.find((one) => one.id === line.itemId)!
      const row: { id: string } = await tx.purchaseRequestItem.create({ data: { organizationId: orgId, requestId: created.id, name: item.name, quantity: new Prisma.Decimal(line.quantity), unit: item.unit, sortOrder: index }, select: { id: true } })
      const material = order?.materials.find((one) => one.productId === line.itemId)
      if (material) await tx.productionOrderMaterial.updateMany({ where: { organizationId: orgId, id: material.id }, data: { state: "asked", purchaseRequestItemId: row.id } })
    }
    return created
  })
  const number = procurementNumber("request", request.seq)
  await logAudit(orgId, "create", "purchase_request", request.id, number, { newValue: { productionOrderId: order?.id ?? null, items: asked.lines.length }, userId })
  await notifyProcurement({ orgId, actorId: userId, entityType: "purchase_request", entityId: request.id, recipients: await purchasersOf(orgId), event: { kind: "request.submitted", number, title } })
  await emitPurchaseRequestSubmitted(orgId, request.id)
  return { id: request.id, number }
}
