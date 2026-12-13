import { NextRequest, NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { runProductionOverdueJob } from "@/lib/manufacturing/overdue-job"
import { runProcurementOverdueJob } from "@/lib/procurement/overdue-job"

/**
 * Hourly: purchase orders whose supplier is late (src/lib/procurement/overdue-job.ts),
 * then the workshop's own late orders (src/lib/manufacturing/overdue-job.ts) — each under
 * its own lease, and one failing does not stop the other.
 */
export async function POST(req: NextRequest) {
  const cronError = requireCronAuth(req)
  if (cronError) return cronError
  const production = await runProductionOverdueJob().then(
    (result) => (result.status === "skipped" ? { skipped: true } : result.value),
    (error) => {
      console.error("[Manufacturing overdue] Error:", error)
      return { failed: true }
    },
  )
  try {
    const result = await runProcurementOverdueJob()
    if (result.status === "skipped") return NextResponse.json({ success: true, skipped: true, reason: result.reason, production })
    return NextResponse.json({ success: true, data: result.value, production })
  } catch (error) {
    console.error("[Procurement overdue] Error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
