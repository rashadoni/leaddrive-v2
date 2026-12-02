import { NextResponse } from "next/server"
import { withMobileRls } from "@/lib/with-mobile-rls"
import { requireMobileCapability } from "@/lib/mtm/mobile-capabilities"
import { managerVisitDetail } from "@/lib/mtm/manager-visits"

/**
 * GET /api/v1/mtm/mobile/manager/visits/:id — one visit of the manager's line
 * in detail: times, distance from the clinic at check-in, the presentations
 * opened and for how long, photos, result (src/lib/mtm/manager-visits.ts).
 * Outside his line it is not found.
 */
export const GET = withMobileRls(async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const forbidden = requireMobileCapability(auth, "TEAM_READ")
  if (forbidden) return forbidden
  const { id } = await params
  const data = await managerVisitDetail(auth, id)
  if (!data) return NextResponse.json({ success: false, error: "Visit not found", code: "MTM_VISIT_NOT_FOUND" }, { status: 404 })
  return NextResponse.json({ success: true, data })
})
