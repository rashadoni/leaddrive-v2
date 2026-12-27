import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { orderRefused, submitPaymentOrder } from "@/lib/finance/payment-orders"
import { notifyPaymentOrderPending } from "@/lib/finance/telegram-notify"

type RouteContext = { params: Promise<{ id: string }> }

// POST — draft → pending_approval
export const POST = withRlsAuth<RouteContext>("finance", "write", async (_req, { orgId }, { params }) => {
  const { id } = await params

  let order
  try {
    order = await submitPaymentOrder(orgId, id)
  } catch (e) {
    return orderRefused(e)
  }

  await notifyPaymentOrderPending({
    id: order.id,
    orderNumber: order.orderNumber,
    counterpartyName: order.counterpartyName,
    amount: order.amount,
    currency: order.currency,
    purpose: order.purpose,
  }, orgId)

  return NextResponse.json({ data: order })
})
