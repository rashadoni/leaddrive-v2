/** The lines written by hand on one person's slip, or what stands for them from month to month. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { savePayrollPerson } from "@/lib/mtm/payroll-store"

type RouteContext = { params: Promise<{ agentId: string }> }
export const PUT = withMtmAttendanceAuth<RouteContext>("write", async (req, auth, context) => {
  try {
    return attendanceRequestResponse(await savePayrollPerson(documentsReviewer(auth), await paramOf(context, "agentId", "MTM_ATTENDANCE_PAYROLL_PERSON_NOT_FOUND"), await readSmallJson(req)))
  } catch (error) { return documentsFailure(error) }
})
