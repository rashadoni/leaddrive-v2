import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { leaveActor } from "@/lib/mtm/leave-http"
import { readLeaveEmployee } from "@/lib/mtm/leave-store"

type Context = { params: Promise<{ agentId: string }> }

export const GET = withMtmAttendanceAuth<Context>("read", async (_req, auth, { params }) => {
  try { return attendanceRequestResponse(await readLeaveEmployee(leaveActor(auth), (await params).agentId)) }
  catch (error) { return attendanceRequestFailure(error) }
})
