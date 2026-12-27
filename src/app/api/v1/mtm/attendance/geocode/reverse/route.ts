import { NextResponse } from "next/server"
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { answerPinAddress } from "@/lib/mtm/geocode-http"

/** The address under the office's pin (src/components/mtm/attendance-first-steps.tsx). */
export const GET = withMtmAttendanceAuth("read", async (req, auth) => {
  if (!auth.canManagePersonnel) return NextResponse.json({ error: "Forbidden", code: "MTM_ATTENDANCE_ADMIN_REQUIRED" }, { status: 403 })
  return answerPinAddress(req, auth)
})
