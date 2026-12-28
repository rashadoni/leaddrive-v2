import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { loadMonthly } from "@/lib/invoices/monthly-store"

/** «Hər ay»: the invoices that write themselves — schedules and contracts — with the nearest of each and the month ahead. */
export const GET = withRlsAuth("invoices", "read", async (_req, { orgId }) => {
  try {
    return NextResponse.json({ success: true, data: await loadMonthly(orgId) })
  } catch (error) {
    console.error("[invoices/monthly]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
