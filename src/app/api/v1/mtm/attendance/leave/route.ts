import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { leaveActor } from "@/lib/mtm/leave-http"
import { readLeaveOverview } from "@/lib/mtm/leave-store"

export const GET = withMtmAttendanceAuth("read", async (req, auth) => {
  try { return attendanceRequestResponse(await readLeaveOverview(leaveActor(auth), Object.fromEntries(req.nextUrl.searchParams))) }
  catch (error) { return attendanceRequestFailure(error) }
})
