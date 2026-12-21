import { NextResponse } from "next/server"
import { withMobileRls } from "@/lib/with-mobile-rls"
import { requireMobileCapability } from "@/lib/mtm/mobile-capabilities"
import { managerVisitFeed } from "@/lib/mtm/manager-visits"

/**
 * GET /api/v1/mtm/mobile/manager/visits?date=YYYY-MM-DD — the day's visits of
 * the manager's line for «Komanda» → «Bu gün · vizitlər», the open ones first
 * (src/lib/mtm/manager-visits.ts). Without a date: today, company time.
 */
export const GET = withMobileRls(async (req, auth) => {
  const forbidden = requireMobileCapability(auth, "TEAM_READ")
  if (forbidden) return forbidden
  const data = await managerVisitFeed(auth, new URL(req.url).searchParams.get("date"))
  return NextResponse.json({ success: true, data })
})
