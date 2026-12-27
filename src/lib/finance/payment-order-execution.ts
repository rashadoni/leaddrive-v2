/**
 * Carrying out an approved payment order: the button on «Payments» and a bank statement's line that shows the money
 * left (lib/finance/bank-statement). Approved → executed exactly once; the bill it pays gets its payment; the registry
 * gets the order's row. Undone from the statement line that did it, or by an administrator (payment-orders.ts).
 */
import { Prisma } from "@prisma/client"
import { applyBillPayment } from "@/lib/finance/bill-payment"
import { removeBillPaymentInTx } from "@/lib/finance/bill-store"

export class OrderNoLongerApprovedError extends Error {}

export async function executePaymentOrderInTx(tx: Prisma.TransactionClient, input: { orgId: string; orderId: string; at: Date; userId: string | null }) {
  const { orgId, orderId, at, userId } = input
  const order = await tx.paymentOrder.findFirst({ where: { id: orderId, organizationId: orgId } })
  if (!order) throw new OrderNoLongerApprovedError()
  // Claim the order: approved → executed, exactly once. Two requests that both read «approved» used to each record the payment.
  const claimed = await tx.paymentOrder.updateMany({
    where: { id: orderId, organizationId: orgId, status: "approved" },
    data: { status: "executed", executedAt: at },
  })
  if (claimed.count !== 1) throw new OrderNoLongerApprovedError()

  // The order's own column is a Float; the bill's are NUMERIC(18,4).
  const billPayment = order.billId
    ? (await applyBillPayment(tx, {
      organizationId: orgId,
      billId: order.billId,
      amount: new Prisma.Decimal(order.amount).toDecimalPlaces(4),
      currency: order.currency,
      paymentMethod: order.paymentMethod,
      paymentDate: at,
      reference: order.orderNumber,
      notes: null,
      createdBy: userId,
    })).payment
    : null

  await tx.paymentRegistryEntry.create({
    data: {
      organizationId: orgId,
      direction: "outgoing",
      amount: order.amount,
      currency: order.currency,
      counterpartyName: order.counterpartyName,
      counterpartyId: order.counterpartyId,
      sourceType: "payment_order",
      sourceId: order.id,
      billId: order.billId,
      category: "vendor_payment",
      paymentDate: at,
      description: `${order.orderNumber}: ${order.purpose}`,
      createdBy: userId,
    },
  })
  return { order, billPaymentId: billPayment?.id ?? null }
}

/** Back to «approved»: carrying it out was a mistake. */
export async function unexecutePaymentOrderInTx(tx: Prisma.TransactionClient, input: { orgId: string; orderId: string; billPaymentId: string | null }) {
  const { orgId, orderId, billPaymentId } = input
  const reopened = await tx.paymentOrder.updateMany({
    where: { id: orderId, organizationId: orgId, status: "executed" },
    data: { status: "approved", executedAt: null },
  })
  if (reopened.count !== 1) return false
  await tx.paymentRegistryEntry.deleteMany({ where: { organizationId: orgId, sourceType: "payment_order", sourceId: orderId } })
  if (billPaymentId) await removeBillPaymentInTx(tx, orgId, billPaymentId)
  return true
}
