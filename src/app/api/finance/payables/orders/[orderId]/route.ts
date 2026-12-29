import { NextResponse } from "next/server"
import { billsOfOrder } from "@/lib/finance/order-bills"
import { withRlsAuth } from "@/lib/with-rls"

/** GET — the bills of one supplier order beside what was ordered and what has arrived, and those of the supplier that may belong to it. */
export const GET = withRlsAuth("finance", "read", async (_req, { orgId }, { params }: { params: Promise<{ orderId: string }> }) => {
  const data = await billsOfOrder(orgId, (await params).orderId)
  return data ? NextResponse.json({ data }) : NextResponse.json({ error: "Not found", code: "ORDER_NOT_FOUND" }, { status: 404 })
})
