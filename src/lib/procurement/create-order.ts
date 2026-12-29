/** A draft order to a supplier with its number, its first event and what it changes around it. Every way to make an order — a quote, by hand, a tender, an agreed price — ends here, inside its own transaction. */
import type { Prisma } from "@prisma/client"
import { nextProcurementSeq } from "@/lib/procurement/numbering"
import { orderLines, orderTotal, recordOrderEvent, type OrderLineInput } from "@/lib/procurement/orders"

export interface NewOrder {
  orgId: string; userId: string; supplierId: string; requestId: string | null; dealId: string | null; quoteId: string | null
  departmentId: string | null; category: string | null; currency: string; expectedDeliveryAt: Date | null; note: string | null; lines: OrderLineInput[]; data?: Record<string, unknown>
}
export async function insertOrder(tx: Prisma.TransactionClient, order: NewOrder): Promise<{ id: string; seq: number; status: string }> {
  const { orgId, userId, lines, data, ...own } = order, stored = orderLines(orgId, lines)
  const seq = await nextProcurementSeq(tx, orgId, "order")
  const created = await tx.purchaseOrder.create({ data: { organizationId: orgId, seq, ...own, totalAmount: orderTotal(stored), createdById: userId, items: { create: stored } }, select: { id: true, seq: true, status: true } })
  await recordOrderEvent(tx, { orgId, orderId: created.id, type: "created", actorId: userId, toStatus: "draft", data: { quoteId: order.quoteId, ...data } })
  if (order.quoteId) await tx.supplierQuote.update({ where: { id: order.quoteId }, data: { status: "selected" } })
  if (order.requestId) await tx.purchaseRequest.updateMany({ where: { id: order.requestId, organizationId: orgId, status: { in: ["submitted", "in_progress"] } }, data: { status: "ordered" } })
  return created
}
