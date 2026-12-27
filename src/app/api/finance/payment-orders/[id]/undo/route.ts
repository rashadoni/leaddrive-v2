import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { undoPaymentOrder, orderRefused } from "@/lib/finance/payment-orders"

type RouteContext = { params: Promise<{ id: string }> }

// POST — executed → approved: the payment is off the bill (an administrator's, as every deletion here)
export const POST = withRlsAuth<RouteContext>("finance", "delete", async (_req, { orgId, userId }, { params }) => {
  const { id } = await params
  try {
    return NextResponse.json({ data: await undoPaymentOrder(orgId, userId || null, id) })
  } catch (e) {
    return orderRefused(e)
  }
})
