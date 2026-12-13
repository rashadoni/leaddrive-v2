import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { leaveActor, leaveBody } from "@/lib/mtm/leave-http"
import { saveLeaveNorm } from "@/lib/mtm/leave-store"

export const PUT = withMtmAttendanceAuth("write", async (req, auth) => {
  try { return attendanceRequestResponse(await saveLeaveNorm(leaveActor(auth), await leaveBody(req))) }
  catch (error) { return attendanceRequestFailure(error) }
})
