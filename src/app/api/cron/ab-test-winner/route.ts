import { NextRequest, NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { runAbTestWinners } from "@/lib/campaigns/ab-test-winner"

/**
 * A/B winners, on demand. The schedule does not call this route: the
 * every-minute `campaign-scheduled-send` cron runs the same job. Kept for a
 * manual run; it claims campaigns the same way, so it never doubles a send.
 */
export async function POST(req: NextRequest) {
  const cronError = requireCronAuth(req)
  if (cronError) return cronError

  try {
    const summary = await runAbTestWinners()
    return NextResponse.json({ success: true, processed: summary.sent, data: summary })
  } catch (error) {
    console.error("[Cron] A/B test winner selection error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
