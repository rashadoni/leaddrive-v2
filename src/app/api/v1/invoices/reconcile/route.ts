import { NextResponse } from "next/server"
import { loadReconcile } from "@/lib/invoices/reconcile/store"
import { withRlsAuth } from "@/lib/with-rls"

/** «Üzləşmə»: every customer of a period (`?period=2026` or `2026-4`) — what they owe at its end and whether they see the same. */
export const GET = withRlsAuth("invoices", "read", async (req, { orgId }) => {
  try {
    return NextResponse.json({ success: true, data: await loadReconcile(orgId, req.nextUrl.searchParams.get("period")) })
  } catch (error) {
    console.error("[invoices/reconcile]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
