import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { leaveActor, leaveBody } from "@/lib/mtm/leave-http"
import { issueLeaveOrder, readLeaveOrders } from "@/lib/mtm/leave-orders"

export const GET = withMtmAttendanceAuth("read", async (_req, auth) => {
  try { return attendanceRequestResponse(await readLeaveOrders(leaveActor(auth))) }
  catch (error) { return attendanceRequestFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try { return attendanceRequestResponse(await issueLeaveOrder(leaveActor(auth), await leaveBody(req))) }
  catch (error) { return attendanceRequestFailure(error) }
})
