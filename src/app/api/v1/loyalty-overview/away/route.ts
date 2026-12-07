/**
 * GET /api/v1/loyalty-overview/away — «Показать список» on the loyalty
 * dashboard (owner 2026-12-07): the members not seen at the till for 30 days,
 * the ones who stopped coming most recently first. Names, tier, points and the
 * last visit — no phones.
 */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { AWAY_AFTER_DAYS } from "@/lib/loyalty/program-summary"
import { loadAwayMembers } from "@/lib/loyalty/reward-reminders"

/** The panel lists this many; the total says how many more there are. */
const LISTED = 100

export const GET = withRlsAuth("loyalty", "read", async (_req, auth) => {
  try {
    return NextResponse.json({ success: true, data: await loadAwayMembers(auth.orgId, AWAY_AFTER_DAYS, LISTED) })
  } catch (error) {
    console.error("[loyalty away] failed", error instanceof Error ? error.name : typeof error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
