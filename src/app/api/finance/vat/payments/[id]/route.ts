/** PUT — taking back a payment entered by mistake. Whoever enters payments does it: it moves no money, unlike a DELETE of Finance. */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { vatRoute } from "@/lib/finance/vat/http"
import { removePayment } from "@/lib/finance/vat/store"

type RouteContext = { params: Promise<{ id: string }> }

export const PUT = withRlsAuth<RouteContext>("finance", "write", async (_req, { orgId, userId }, { params }) => vatRoute(orgId, async () => {
  await removePayment(orgId, userId, (await params).id)
  return NextResponse.json({ data: { ok: true } })
}))
