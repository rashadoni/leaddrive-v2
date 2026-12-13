import { NextRequest, NextResponse } from "next/server"
import { requireCronAuth } from "@/lib/cron-auth"
import { runWithRlsBypass } from "@/lib/rls-context"
import { detectNegativeSpikes } from "@/lib/social/spike-alerts"

/**
 * «Всплеск негатива»: tells an organization's managers when negative mentions
 * jump. Only the alarm, nothing is collected here (owner, 2026-12-14: «Да,
 * поставь»). Until then it was called by `/api/cron/social-poll` alone, which
 * also polls every account and is in no schedule a deploy installs.
 *
 * Told once per organization and clock hour, whoever calls it and how often:
 * the marker is written under the tenant's fence (spike-alerts.ts).
 */
export async function POST(req: NextRequest) {
  return runWithRlsBypass(async () => {
    const authError = requireCronAuth(req)
    if (authError) return authError

    try {
      return NextResponse.json({ success: true, data: { spikes: await detectNegativeSpikes() } })
    } catch (error) {
      console.error("[social negative spikes cron]", error)
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }
  })
}
