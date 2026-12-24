import { NextRequest, NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { runMtmDemoPulseJob } from "@/lib/mtm/demo-pulse"
import { runPersonnelDemoJob } from "@/lib/mtm/personnel-demo"

/**
 * Every ten minutes: advance the demo organization's field day
 * (src/lib/mtm/demo-pulse.ts). Only organizations flagged `mtm-demo-pulse`
 * are touched; every write is keyed, so a repeated tick changes nothing.
 *
 * On the same tick, the invented office staff of the demonstration company
 * (src/lib/mtm/personnel-demo.ts). Its failure costs the field day nothing.
 */
export async function POST(req: NextRequest) {
  // Authenticate first: the job enters an RLS bypass to find flagged tenants.
  const cronError = requireCronAuth(req)
  if (cronError) return cronError

  if (new URL(req.url).searchParams.get("smoke") === "1") {
    return NextResponse.json({ success: true, data: { organizations: 0, agents: [], smoke: true } })
  }

  try {
    const personnel = await runPersonnelDemoJob().catch((error: unknown) => {
      console.error("[MTM Cron] personnel-demo failed:", error instanceof Error ? error.message : typeof error)
      return null
    })
    const result = await runMtmDemoPulseJob()
    if (result.status === "skipped") {
      return NextResponse.json({ success: true, skipped: true, reason: result.reason })
    }
    return NextResponse.json({ success: true, data: { ...result.value, personnel: personnel?.status === "completed" ? personnel.value : null } })
  } catch (error) {
    console.error("[MTM Cron] demo-pulse failed:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
