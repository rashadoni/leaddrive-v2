import { NextResponse } from "next/server"
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { answerAddressSearch } from "@/lib/mtm/geocode-http"

/** The office on the map: an address typed in the first steps (src/components/mtm/attendance-first-steps.tsx). */
export const GET = withMtmAttendanceAuth("read", async (req, auth) => {
  if (!auth.canManagePersonnel) return NextResponse.json({ error: "Forbidden", code: "MTM_ATTENDANCE_ADMIN_REQUIRED" }, { status: 403 })
  return answerAddressSearch(req, auth)
})
