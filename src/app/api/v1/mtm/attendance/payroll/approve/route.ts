/** The month as it was shown is approved: every slip is frozen, and people see theirs. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { approvePayroll } from "@/lib/mtm/payroll-store"

export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    return attendanceRequestResponse(await approvePayroll(documentsReviewer(auth), await readSmallJson(req, 4_096)))
  } catch (error) { return documentsFailure(error) }
})
