/** One issued thing: `return` — it came back, `keep` — it did not after all, `remove` — it was never given. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { changeProperty } from "@/lib/mtm/employee-property-store"

export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), agentId = await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND"), id = await paramOf(context, "propertyId", "MTM_ATTENDANCE_PROPERTY_NOT_FOUND")
    return attendanceRequestResponse(await changeProperty(reviewer, agentId, id, await readSmallJson(req)))
  } catch (error) { return documentsFailure(error) }
})
