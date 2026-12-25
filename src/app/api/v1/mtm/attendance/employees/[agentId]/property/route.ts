/** An employee's card → «Əmlak»: what they have and had. POST — give something out, one thing or several. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { issueProperty, readEmployeeProperty } from "@/lib/mtm/employee-property-store"

const NOT_FOUND = "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND"
export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try {
    return attendanceRequestResponse(await readEmployeeProperty(documentsReviewer(auth), await paramOf(context, "agentId", NOT_FOUND)))
  } catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), agentId = await paramOf(context, "agentId", NOT_FOUND)
    return attendanceRequestResponse(await issueProperty(reviewer, agentId, await readSmallJson(req)), 201)
  } catch (error) { return documentsFailure(error) }
})
