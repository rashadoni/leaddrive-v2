/**
 * A request to «Закупки» from the warehouse: for what the workshop is short of (ERP card 047a, rule B-499b) — only what is missing, the rest is there already —
 * and for what is about to run out (card 047c, rule B-607). Each line names its item, so that what is on its way is known. A material of an order remembers the request, as when the foreman asks from the order's own card.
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

export interface AskedLine { itemId: string; quantity: string; /** Said to purchasing beside the line: whom it is usually bought from. */ note?: string }
export async function askPurchasing(orgId: string, userId: string, asked: { orderId?: string; title: string; lines: readonly AskedLine[]; /** «Нужно к»: a day of the organization. */ neededBy?: string }): Promise<{ id: string; number: string }> {
  const [items, order, now] = await Promise.all([
    prisma.product.findMany({ where: { organizationId: orgId, id: { in: asked.lines.map((one) => one.itemId) } }, select: { id: true, name: true, unit: true } }) as Promise<{ id: string; name: string; unit: string | null }[]>,
    (asked.orderId ? prisma.productionOrder.findFirst({ where: { organizationId: orgId, id: asked.orderId }, select: { id: true, seq: true, name: true, dealId: true, dueDate: true, materials: { select: { id: true, productId: true } } } }) : null) as Promise<{ id: string; seq: number; name: string; dealId: string | null; dueDate: Date; materials: { id: string; productId: string | null }[] } | null> | null,
    organizationNow(orgId),
  ])
  if (asked.orderId && !order) throw new ErpRefusal("PRODUCTION_ORDER_NOT_FOUND", 404, { field: "orderId" })
  if (asked.lines.some((one) => !items.some((item) => item.id === one.itemId))) throw new ErpRefusal("ITEM_NOT_FOUND", 404, { field: "lines" })
  const today = new Date(`${now.slice(0, 10)}T00:00:00.000Z`)
  const neededBy = order?.dueDate ?? (asked.neededBy ? new Date(`${asked.neededBy}T00:00:00.000Z`) : today)
  const title = order ? `${order.name} · ${productionNumber(order.seq)}` : asked.title
  const request = await inTransaction(async (tx) => {
    const created: { id: string; seq: number } = await tx.purchaseRequest.create({
      data: { organizationId: orgId, seq: await nextProcurementSeq(tx, orgId, "request"), dealId: order?.dealId ?? null, title, status: "submitted", submittedAt: new Date(), neededBy: neededBy > today ? neededBy : today, requestedById: userId }, select: { id: true, seq: true },
    })
    for (const [index, line] of asked.lines.entries()) {
      const item = items.find((one) => one.id === line.itemId)!
      const row: { id: string } = await tx.purchaseRequestItem.create({ data: { organizationId: orgId, requestId: created.id, productId: item.id, name: item.name, quantity: new Prisma.Decimal(line.quantity), unit: item.unit, note: line.note || null, sortOrder: index }, select: { id: true } })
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
