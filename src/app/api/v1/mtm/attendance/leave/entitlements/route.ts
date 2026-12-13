import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { leaveActor, leaveBody } from "@/lib/mtm/leave-http"
import { saveLeaveEntitlement } from "@/lib/mtm/leave-store"

export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try { return attendanceRequestResponse(await saveLeaveEntitlement(leaveActor(auth), await leaveBody(req))) }
  catch (error) { return attendanceRequestFailure(error) }
})
