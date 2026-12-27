import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { billRefused } from "@/lib/finance/bill-http"
import { takeBillPaymentOff } from "@/lib/finance/bill-store"

type RouteContext = { params: Promise<{ id: string; paymentId: string }> }

// DELETE — a payment recorded by mistake: off the bill and out of the registry
export const DELETE = withRlsAuth<RouteContext>("finance", "delete", async (_req, { orgId, userId }, { params }) => {
  const { id, paymentId } = await params
  try {
    const removed = await takeBillPaymentOff(orgId, userId || null, id, paymentId)
    return removed ? NextResponse.json({ data: { success: true } }) : NextResponse.json({ error: "Not found" }, { status: 404 })
  } catch (e) {
    return billRefused(e)
  }
})
