import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { cancelPaymentOrder, orderRefused } from "@/lib/finance/payment-orders"

type RouteContext = { params: Promise<{ id: string }> }

// POST — an order that will not be paid: from any status but «executed»
export const POST = withRlsAuth<RouteContext>("finance", "write", async (_req, { orgId, userId }, { params }) => {
  const { id } = await params
  try {
    return NextResponse.json({ data: await cancelPaymentOrder(orgId, userId || null, id) })
  } catch (e) {
    return orderRefused(e)
  }
})
