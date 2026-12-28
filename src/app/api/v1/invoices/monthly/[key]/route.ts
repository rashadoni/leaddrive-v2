import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { loadMonthlyCard } from "@/lib/invoices/monthly-store"

type RouteContext = { params: Promise<{ key: string }> }

/** One of them: the id of a schedule, or «c-<id>» of a contract — its last invoices, the nearest ones and the sheet of the next. */
export const GET = withRlsAuth<RouteContext>("invoices", "read", async (_req, { orgId }, { params }) => {
  const { key } = await params
  try {
    const card = await loadMonthlyCard(orgId, key)
    if (!card) return NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
    return NextResponse.json({ success: true, data: card })
  } catch (error) {
    console.error("[invoices/monthly/key]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
