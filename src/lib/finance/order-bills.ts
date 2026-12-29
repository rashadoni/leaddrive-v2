/**
 * A supplier's bill and the order it is for (docs/module-plans/procurement-merge.md, stage 2). The one door of «Finance» into
 * «Təchizat»: it reads orders and never writes them.
 *
 * Before the money leaves, three papers are laid side by side: what was ordered, what has arrived, what is billed. The bills of
 * an order are counted in the order they came, so of two bills for one delivery the second is the one that is stopped. What does
 * not agree waits until a person says why it may be paid; whoever took the goods in does not say it while somebody else can. The
 * word holds for the excess it was given for: a bigger one is asked again. A line of a bank statement asks nothing — that money
 * has left.
 */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { BillPaymentRefused } from "@/lib/finance/bill-payment"
import { checkBills, type BillCheck, type CheckedBill } from "@/lib/finance/order-check"
import { procurementNumber } from "@/lib/procurement/numbering"
import { foldText } from "@/lib/finance/pay/board"

type Db = Prisma.TransactionClient | typeof prisma
const cents = (value: unknown) => Math.round(Number(String(value ?? 0)) * 100) / 100

export class OrderBillError extends Error {
  constructor(readonly code: "NOT_FOUND" | "ORDER_NOT_FOUND" | "OTHER_SUPPLIER" | "REASON_NEEDED" | "NOTHING_TO_ALLOW" | "RECEIVED_BY_YOU" | "PERSON_ONLY") { super(code) }
}
export const ORDER_BILL_STATUS: Record<OrderBillError["code"], number> = { NOT_FOUND: 404, ORDER_NOT_FOUND: 404, OTHER_SUPPLIER: 409, REASON_NEEDED: 400, NOTHING_TO_ALLOW: 409, RECEIVED_BY_YOU: 403, PERSON_ONLY: 403 }

const BILL = { id: true, billNumber: true, vendorId: true, vendorName: true, totalAmount: true, paidAmount: true, currency: true, status: true, issueDate: true, createdAt: true, orderOkAt: true, orderOkBy: true, orderOkReason: true, orderOkExcess: true } as const
type Bill = { id: string; billNumber: string; vendorId: string | null; vendorName: string; totalAmount: unknown; paidAmount: unknown; currency: string; status: string; issueDate: Date; createdAt: Date; orderOkAt: Date | null; orderOkBy: string | null; orderOkReason: string | null; orderOkExcess: unknown }
type Line = { quantity: unknown; unitPrice: unknown; receivedQuantity: unknown }

async function sceneOf(db: Db, orgId: string, orderId: string) {
  const order = await db.purchaseOrder.findFirst({
    where: { id: orderId, organizationId: orgId },
    select: { id: true, seq: true, status: true, currency: true, totalAmount: true, supplierId: true, supplier: { select: { name: true, voen: true } }, items: { orderBy: { sortOrder: "asc" }, select: { name: true, quantity: true, unitPrice: true, receivedQuantity: true } } },
  })
  if (!order) return null
  const bills: Bill[] = await db.bill.findMany({ where: { organizationId: orgId, purchaseOrderId: orderId, status: { not: "cancelled" } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: BILL })
  const received = cents((order.items as Line[]).reduce((sum, line) => sum + Number(line.receivedQuantity) * Number(line.unitPrice), 0))
  const checks = checkBills({ currency: order.currency, supplierId: order.supplierId, ordered: cents(order.totalAmount), received }, bills.map((bill) => ({
    id: bill.id, total: cents(bill.totalAmount), currency: bill.currency.toUpperCase(), supplierId: bill.vendorId, draft: bill.status === "draft",
    allowed: bill.orderOkAt ? cents(bill.orderOkExcess) : null,
  })))
  return { order, bills, received, checks }
}

export interface OrderBillRow extends CheckedBill { number: string; day: string; paid: number; status: string }
export interface OrderBills {
  order: { id: string; number: string; supplier: { id: string; name: string }; currency: string; ordered: number; received: number; billed: number; paid: number; title: string }
  bills: OrderBillRow[]
  /** Of this supplier and tied to nothing yet: one press says «it is for this order». */
  likely: { kind: "bill" | "eqaime"; id: string; number: string; day: string; total: number; currency: string }[]
}

const FRESH_DAYS = 120
export async function billsOfOrder(orgId: string, orderId: string): Promise<OrderBills | null> {
  const scene = await sceneOf(prisma, orgId, orderId)
  if (!scene) return null
  const { order, bills, checks } = scene
  const since = new Date(Date.now() - FRESH_DAYS * 86_400_000), voen = order.supplier.voen?.trim()
  const [free, invoices] = await Promise.all([
    prisma.bill.findMany({ where: { organizationId: orgId, vendorId: order.supplierId, purchaseOrderId: null, status: { not: "cancelled" }, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 4, select: BILL }) as Promise<Bill[]>,
    prisma.eQaimeInvoice.findMany({
      where: { organizationId: orgId, direction: "inbox", billId: null, issuedAt: { gte: since }, OR: [{ counterpartyCompanyId: order.supplierId }, ...(voen ? [{ counterpartyVoen: voen }] : [])] },
      orderBy: { issuedAt: "desc" }, take: 4, select: { id: true, serialNumber: true, issuedAt: true, totalAmount: true },
    }) as Promise<{ id: string; serialNumber: string; issuedAt: Date; totalAmount: unknown }[]>,
  ])
  const day = (date: Date) => date.toISOString().slice(0, 10), names = (order.items as { name: string }[]).map((line) => line.name)
  return {
    order: {
      id: order.id, number: procurementNumber("order", order.seq), supplier: { id: order.supplierId, name: order.supplier.name }, currency: order.currency, ordered: cents(order.totalAmount), received: scene.received,
      billed: cents(bills.reduce((sum, bill) => sum + cents(bill.totalAmount), 0)), paid: cents(bills.reduce((sum, bill) => sum + cents(bill.paidAmount), 0)),
      title: names.length ? `${names[0].slice(0, 200)}${names.length > 1 ? ` +${names.length - 1}` : ""}` : procurementNumber("order", order.seq),
    },
    bills: bills.map((bill) => ({ ...checks.get(bill.id)!, number: bill.billNumber, day: day(bill.issueDate), paid: cents(bill.paidAmount), status: bill.status })),
    likely: [
      ...invoices.map((one) => ({ kind: "eqaime" as const, id: one.id, number: one.serialNumber, day: day(one.issuedAt), total: cents(one.totalAmount), currency: "AZN" })),
      ...free.map((bill) => ({ kind: "bill" as const, id: bill.id, number: bill.billNumber, day: day(bill.issueDate), total: cents(bill.totalAmount), currency: bill.currency.toUpperCase() })),
    ].slice(0, 5),
  }
}

/** What the card of a bill says of its order. */
export interface BillOrder { id: string; number: string; ordered: number; received: number; billed: number; check: BillCheck; ok: { by: string | null; at: string; reason: string } | null }
export async function orderOfBill(orgId: string, billId: string): Promise<BillOrder | null> {
  const bill = await prisma.bill.findFirst({ where: { id: billId, organizationId: orgId }, select: { purchaseOrderId: true } })
  const scene = bill?.purchaseOrderId ? await sceneOf(prisma, orgId, bill.purchaseOrderId) : null
  const own = scene?.bills.find((one) => one.id === billId)
  if (!scene || !own) return null
  const who = own.orderOkBy ? await prisma.user.findFirst({ where: { id: own.orderOkBy, organizationId: orgId }, select: { name: true, email: true } }) : null
  return {
    id: scene.order.id, number: procurementNumber("order", scene.order.seq), ordered: cents(scene.order.totalAmount), received: scene.received, billed: cents(scene.bills.reduce((sum, one) => sum + cents(one.totalAmount), 0)),
    check: scene.checks.get(billId)!, ok: own.orderOkAt ? { by: who?.name || who?.email || null, at: own.orderOkAt.toISOString(), reason: own.orderOkReason ?? "" } : null,
  }
}

/** Before a payment by hand: the bill's order is read inside the same transaction. */
export async function refuseUnsettled(tx: Prisma.TransactionClient, orgId: string, billId: string): Promise<void> {
  const bill = await tx.bill.findFirst({ where: { id: billId, organizationId: orgId }, select: { purchaseOrderId: true } })
  if (!bill?.purchaseOrderId) return
  const scene = await sceneOf(tx, orgId, bill.purchaseOrderId)
  if (scene?.checks.get(billId)?.blocked) throw new BillPaymentRefused("ORDER_MISMATCH", { number: procurementNumber("order", scene.order.seq) })
}

/** The bill is for this order — or for none. One supplier on both. */
export async function tieBillToOrder(tx: Prisma.TransactionClient, orgId: string, billId: string, orderId: string | null): Promise<void> {
  await tx.$executeRaw`SELECT 1 FROM "bills" WHERE "id" = ${billId} AND "organizationId" = ${orgId} FOR NO KEY UPDATE`
  const bill = await tx.bill.findFirst({ where: { id: billId, organizationId: orgId }, select: { vendorId: true, vendorName: true } })
  if (!bill) throw new OrderBillError("NOT_FOUND")
  if (orderId) {
    const order = await tx.purchaseOrder.findFirst({ where: { id: orderId, organizationId: orgId }, select: { supplierId: true, supplier: { select: { name: true } } } })
    if (!order) throw new OrderBillError("ORDER_NOT_FOUND")
    if (bill.vendorId ? bill.vendorId !== order.supplierId : foldText(bill.vendorName) !== foldText(order.supplier.name)) throw new OrderBillError("OTHER_SUPPLIER")
  }
  await tx.bill.update({ where: { id: billId }, data: { purchaseOrderId: orderId, orderOkAt: null, orderOkBy: null, orderOkReason: null, orderOkExcess: null } })
}

/** Who marked the goods of this order as arrived: by hand or by posting the document. */
async function receiversOf(orgId: string, orderId: string): Promise<Set<string>> {
  const events: { actorId: string | null }[] = await prisma.purchaseOrderEvent.findMany({ where: { organizationId: orgId, orderId, type: "receipt", actorId: { not: null } }, select: { actorId: true } })
  return new Set(events.flatMap((event) => event.actorId ?? []))
}
const DECIDES = ["superadmin", "admin", "manager", "finance"]

/** «Bilirəm, ödənilsin»: why this bill may be paid although it does not agree with the order. */
export async function allowBill(actor: { orgId: string; userId: string | null; role: string }, billId: string, reason: string): Promise<void> {
  const { orgId, userId } = actor
  if (!userId) throw new OrderBillError("PERSON_ONLY")
  if (!reason.trim()) throw new OrderBillError("REASON_NEEDED")
  const seen = await prisma.bill.findFirst({ where: { id: billId, organizationId: orgId }, select: { purchaseOrderId: true, billNumber: true } })
  if (!seen?.purchaseOrderId) throw new OrderBillError("NOT_FOUND")
  if ((await receiversOf(orgId, seen.purchaseOrderId)).has(userId)) {
    const others = await prisma.user.count({ where: { organizationId: orgId, isActive: true, platformSupport: false, id: { not: userId }, role: { in: DECIDES } } })
    if (others > 0) throw new OrderBillError("RECEIVED_BY_YOU")
  }
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT 1 FROM "bills" WHERE "id" = ${billId} AND "organizationId" = ${orgId} FOR NO KEY UPDATE`
    const scene = await sceneOf(tx, orgId, seen.purchaseOrderId!)
    const check = scene?.checks.get(billId)
    if (!check?.blocked) throw new OrderBillError("NOTHING_TO_ALLOW")
    await tx.bill.update({ where: { id: billId }, data: { orderOkAt: new Date(), orderOkBy: userId, orderOkReason: reason.trim().slice(0, 500), orderOkExcess: new Prisma.Decimal(check.excess) } })
    await logAudit(orgId, "update", "bill", billId, seen.billNumber, { oldValue: { orderCheck: check.problem }, newValue: { orderCheck: "allowed", reason: reason.trim(), excess: check.excess }, userId }, tx)
  })
}
