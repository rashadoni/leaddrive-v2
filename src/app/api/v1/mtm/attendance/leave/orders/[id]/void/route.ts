import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { leaveActor, leaveBody } from "@/lib/mtm/leave-http"
import { voidLeaveOrder } from "@/lib/mtm/leave-orders"

type Context = { params: Promise<{ id: string }> }

export const POST = withMtmAttendanceAuth<Context>("write", async (req, auth, { params }) => {
  try { return attendanceRequestResponse(await voidLeaveOrder(leaveActor(auth), (await params).id, await leaveBody(req))) }
  catch (error) { return attendanceRequestFailure(error) }
})
