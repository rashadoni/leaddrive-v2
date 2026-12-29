import { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { notifyPaymentOrderExecuted } from "@/lib/finance/telegram-notify"
import { executePaymentOrderInTx } from "@/lib/finance/payment-order-execution"
import { refuseUnsettled } from "@/lib/finance/order-bills"
import { orderRefused } from "@/lib/finance/payment-orders"

type RouteContext = { params: Promise<{ id: string }> }

// POST — approved → executed (lib/finance/payment-order-execution.ts: the bill's payment and the registry row with it)
export const POST = withRlsAuth<RouteContext>("finance", "write", async (_req, auth, { params }) => {
  const { orgId } = auth
  const { id } = await params

  const order = await prisma.paymentOrder.findFirst({ where: { id, organizationId: orgId } })
  if (!order) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (order.status !== "approved") return NextResponse.json({ error: "Only approved orders can be executed" }, { status: 400 })

  const now = new Date()
  let result
  try {
    result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      if (order.billId) await refuseUnsettled(tx, orgId, order.billId)
      await executePaymentOrderInTx(tx, { orgId, orderId: id, at: now, userId: auth.userId || null })
      return tx.paymentOrder.findFirst({ where: { id, organizationId: orgId } })
    })
  } catch (e) {
    return orderRefused(e)
  }

  // After the commit: the chat, the letter and the bell, as the organization set them up.
  await notifyPaymentOrderExecuted({
    id: order.id,
    orderNumber: order.orderNumber,
    counterpartyName: order.counterpartyName,
    amount: order.amount,
    currency: order.currency,
    purpose: order.purpose,
  }, orgId)

  return NextResponse.json({ data: result })
})
