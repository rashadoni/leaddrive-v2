/**
 * A supplier order and the warehouse (docs/module-plans/procurement-merge.md, stage 2). A «Поступление» is made from an order as a
 * draft; posting it marks what has arrived, taking the posting back takes the mark back. The document stays an ordinary one of
 * «Склад»: this file only fills it and listens to it (`documents-store.ts` calls `syncOrderOfReceipt` where it posts and unposts).
 *
 * `receivedQuantity` never exceeds the order (a CHECK of the table); `stockQuantity` is the part of it that came by documents, so
 * what a person marked by hand before stays theirs.
 */
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { procurementNumber } from "@/lib/procurement/numbering"
import { emitPurchaseOrderStatus } from "@/lib/procurement/events"
import { notifyProcurement } from "@/lib/procurement/notify"
import { recordOrderEvent } from "@/lib/procurement/orders"
import { RECEIVABLE_STATUSES, type PurchaseOrderStatus } from "@/lib/procurement/order-status"
import { foldText, spreadOver, statusAfterReceipt } from "@/lib/procurement/receipt-rules"

type Tx = Prisma.TransactionClient
interface OrderLine { id: string; productId: string | null; quantity: Prisma.Decimal; receivedQuantity: Prisma.Decimal; stockQuantity: Prisma.Decimal }

/** Inside the transaction that posts or unposts the document. A document made from no order costs one read. */
export async function syncOrderOfReceipt(tx: Tx, orgId: string, documentId: string, actorId: string | null): Promise<void> {
  const link = await tx.purchaseOrderReceipt.findUnique({ where: { organizationId_documentId: { organizationId: orgId, documentId } }, select: { orderId: true } })
  if (!link) return
  const { orderId } = link
  await tx.$queryRaw`SELECT "id" FROM "purchase_orders" WHERE "id" = ${orderId} AND "organizationId" = ${orgId} FOR UPDATE`
  const order = await tx.purchaseOrder.findFirst({ where: { id: orderId, organizationId: orgId }, include: { items: { orderBy: { sortOrder: "asc" } } } })
  if (!order || order.status === "cancelled") return
  const came = await tx.$queryRaw<{ itemId: string; quantity: string }[]>`
    SELECT l."itemId", SUM(l."quantity")::text AS "quantity" FROM "purchase_order_receipts" r
      JOIN "erp_documents" d ON d."organizationId" = r."organizationId" AND d."id" = r."documentId" AND d."state" = 'posted'
      JOIN "erp_document_lines" l ON l."organizationId" = d."organizationId" AND l."documentId" = d."id"
     WHERE r."organizationId" = ${orgId} AND r."orderId" = ${orderId} GROUP BY 1`
  const lines = order.items as OrderLine[]
  const next = spreadOver(lines.map((line) => ({ id: line.id, productId: line.productId, quantity: Number(line.quantity), byHand: Number(line.receivedQuantity.minus(line.stockQuantity)) })), new Map(came.map((row) => [row.itemId, Number(row.quantity)])))
  const moved: { itemId: string; quantity: number }[] = []
  for (const line of lines) {
    const stock = next.get(line.id)!
    const difference = Math.round((stock - Number(line.stockQuantity)) * 10_000) / 10_000
    if (difference === 0) continue
    moved.push({ itemId: line.id, quantity: difference })
    await tx.purchaseOrderItem.update({ where: { id: line.id }, data: { stockQuantity: new Prisma.Decimal(stock), receivedQuantity: line.receivedQuantity.plus(new Prisma.Decimal(difference)) } })
  }
  if (moved.length === 0) return
  const after = await tx.purchaseOrderItem.findMany({ where: { orderId, organizationId: orgId }, select: { quantity: true, receivedQuantity: true } })
  const to = statusAfterReceipt(after.map((line: { quantity: Prisma.Decimal; receivedQuantity: Prisma.Decimal }) => ({ quantity: Number(line.quantity), received: Number(line.receivedQuantity) })), order)
  await tx.purchaseOrder.update({ where: { id: orderId }, data: { status: to, ...(to === "received" ? { receivedAt: order.receivedAt ?? new Date(), overdueAt: null } : { receivedAt: null }) } })
  const back = moved.every((one) => one.quantity < 0)
  await recordOrderEvent(tx, { orgId, orderId, type: back ? "receipt_undone" : "receipt", actorId, fromStatus: order.status, toStatus: to, data: { items: moved.map((one) => ({ ...one, quantity: Math.abs(one.quantity) })), documentId } })
}

/** Read before the document is pressed, called after it: tells whoever waits for the goods, once the press has stood. */
export async function orderBehind(orgId: string, documentId: string | undefined): Promise<(actorId: string | null) => Promise<void>> {
  const nothing = async () => {}
  if (!documentId) return nothing
  const link = await prisma.purchaseOrderReceipt.findUnique({ where: { organizationId_documentId: { organizationId: orgId, documentId } }, select: { orderId: true } })
  if (!link) return nothing
  const read = () => prisma.purchaseOrder.findFirst({
    where: { id: link.orderId, organizationId: orgId },
    select: { seq: true, status: true, createdById: true, supplier: { select: { name: true } }, deal: { select: { assignedTo: true } }, request: { select: { requestedById: true } }, items: { select: { receivedQuantity: true } } },
  })
  const sum = (order: Awaited<ReturnType<typeof read>>) => (order?.items ?? []).reduce((all: number, line: { receivedQuantity: Prisma.Decimal }) => all + Number(line.receivedQuantity), 0)
  const before = await read()
  return async (actorId) => {
    const after = await read()
    if (!before || !after || sum(after) === sum(before)) return
    const number = procurementNumber("order", after.seq)
    logAudit(orgId, "receive", "purchase_order", link.orderId, number, { oldValue: { status: before.status }, newValue: { status: after.status, documentId }, userId: actorId ?? undefined })
    if (sum(after) > sum(before)) {
      await notifyProcurement({ orgId, actorId, recipients: [after.deal?.assignedTo ?? null, after.request?.requestedById ?? null, after.createdById], entityType: "purchase_order", entityId: link.orderId, event: { kind: "order.received", number, supplier: after.supplier.name, partial: after.status !== "received" } })
    }
    if (after.status !== before.status) await emitPurchaseOrderStatus(orgId, link.orderId, before.status, after.status)
  }
}

// ─── From the order to the warehouse ─────────────────────────────────────────

export interface ReceivingLine { id: string; name: string; unit: string | null; due: number; item: { id: string; name: string; unit: string | null } | null; /** Known from before, not only alike. */ sure: boolean }
export interface ReceivingDocument { id: string; number: string; date: string; state: "draft" | "posted" }
export interface Receiving { lines: ReceivingLine[]; warehouses: { id: string; name: string }[]; organizations: { id: string; name: string }[]; documents: ReceivingDocument[]; refusal: "CURRENCY" | "STATUS" | null }

export async function receiptsOfOrder(orgId: string, orderId: string): Promise<ReceivingDocument[]> {
  const rows = await prisma.$queryRaw<{ id: string; number: string; date: Date; state: "draft" | "posted" }[]>`
    SELECT d."id", d."number", d."date", d."state" FROM "purchase_order_receipts" r
      JOIN "erp_documents" d ON d."organizationId" = r."organizationId" AND d."id" = r."documentId"
     WHERE r."organizationId" = ${orgId} AND r."orderId" = ${orderId} AND d."state" <> 'marked' ORDER BY d."date" DESC`
  return rows.map((row) => ({ ...row, date: row.date.toISOString().slice(0, 10) }))
}

const ORDER = { items: { orderBy: { sortOrder: "asc" as const }, include: { requestItem: { select: { productId: true } } } } }
const refusalOf = (order: { currency: string; status: string }): Receiving["refusal"] =>
  !RECEIVABLE_STATUSES.includes(order.status as PurchaseOrderStatus) ? "STATUS" : order.currency !== "AZN" ? "CURRENCY" : null

export async function readReceiving(orgId: string, orderId: string): Promise<Receiving | null> {
  const order = await prisma.purchaseOrder.findFirst({ where: { id: orderId, organizationId: orgId }, include: ORDER })
  if (!order) return null
  const named = { where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" as const } }
  type Named = { id: string; name: string }
  const [warehouses, organizations, documents, earlier] = await Promise.all([
    prisma.erpWarehouse.findMany(named) as Promise<Named[]>, prisma.erpLegalEntity.findMany(named) as Promise<Named[]>, receiptsOfOrder(orgId, orderId),
    // What this supplier's line was said to be the last time.
    prisma.purchaseOrderItem.findMany({ where: { organizationId: orgId, productId: { not: null }, order: { supplierId: order.supplierId }, NOT: { orderId } }, orderBy: { id: "desc" }, take: 500, select: { name: true, productId: true } }) as Promise<{ name: string; productId: string }[]>,
  ])
  type Line = { id: string; name: string; unit: string | null; productId: string | null; quantity: Prisma.Decimal; receivedQuantity: Prisma.Decimal; requestItem: { productId: string | null } | null }
  const said = new Map(earlier.map((row) => [foldText(row.name), row.productId]))
  const known = (line: Line) => line.productId ?? line.requestItem?.productId ?? said.get(foldText(line.name)) ?? null
  const ids = [...new Set((order.items as Line[]).flatMap((line) => known(line) ?? []))]
  const goods = { organizationId: orgId, erpKind: { not: "services" } }
  const [byId, byName] = await Promise.all([
    prisma.product.findMany({ where: { ...goods, id: { in: ids } }, select: { id: true, name: true, unit: true } }) as Promise<{ id: string; name: string; unit: string | null }[]>,
    prisma.product.findMany({ where: { ...goods, name: { in: [...new Set((order.items as Line[]).map((line) => line.name.trim()))], mode: "insensitive" } }, select: { id: true, name: true, unit: true } }) as Promise<{ id: string; name: string; unit: string | null }[]>,
  ])
  const items = new Map(byId.map((row) => [row.id, row])), alike = new Map(byName.map((row) => [foldText(row.name), row]))
  return {
    warehouses, organizations, documents, refusal: refusalOf(order),
    lines: (order.items as Line[]).flatMap((line) => {
      const due = Math.round((Number(line.quantity) - Number(line.receivedQuantity)) * 10_000) / 10_000
      if (due <= 0) return []
      const sure = items.get(known(line) ?? "") ?? null
      return [{ id: line.id, name: line.name, unit: line.unit, due, item: sure ?? alike.get(foldText(line.name)) ?? null, sure: Boolean(sure) }]
    }),
  }
}

/** What the document is filled with. The items are kept on the order's lines, so the next receipt of it asks nothing. */
export interface ReceiptLine { orderItemId: string; itemId: string; quantity: number }
export type ReceiptDraft = { ok: false; code: "NOT_FOUND" | "CURRENCY" | "STATUS" | "FOREIGN_LINE" | "ITEM_NOT_FOUND" } | { ok: true; supplierId: string; comment: string; lines: { itemId: string; quantity: string; price: string }[] }

export async function draftOfOrder(orgId: string, orderId: string, asked: readonly ReceiptLine[]): Promise<ReceiptDraft> {
  const order = await prisma.purchaseOrder.findFirst({ where: { id: orderId, organizationId: orgId }, include: ORDER })
  if (!order) return { ok: false, code: "NOT_FOUND" }
  const refusal = refusalOf(order)
  if (refusal) return { ok: false, code: refusal }
  const prices = new Map((order.items as { id: string; unitPrice: Prisma.Decimal }[]).map((line) => [line.id, line.unitPrice]))
  if (asked.some((line) => !prices.has(line.orderItemId))) return { ok: false, code: "FOREIGN_LINE" }
  const wanted = [...new Set(asked.map((line) => line.itemId))]
  if (await prisma.product.count({ where: { organizationId: orgId, id: { in: wanted }, erpKind: { not: "services" } } }) !== wanted.length) return { ok: false, code: "ITEM_NOT_FOUND" }
  return { ok: true, supplierId: order.supplierId, comment: procurementNumber("order", order.seq), lines: asked.map((line) => ({ itemId: line.itemId, quantity: String(line.quantity), price: prices.get(line.orderItemId)!.toDecimalPlaces(4).toString() })) }
}
export async function tieReceipt(orgId: string, orderId: string, documentId: string, actorId: string, lines: readonly ReceiptLine[]): Promise<void> {
  await prisma.$transaction(async (tx: Tx) => {
    for (const line of lines) await tx.purchaseOrderItem.updateMany({ where: { id: line.orderItemId, orderId, organizationId: orgId }, data: { productId: line.itemId } })
    await tx.purchaseOrderReceipt.create({ data: { organizationId: orgId, documentId, orderId, createdById: actorId } })
  })
}
