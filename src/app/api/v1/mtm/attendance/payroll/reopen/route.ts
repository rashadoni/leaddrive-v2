/** An approved month, or an advance, opened again by an administrator. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { reopenPayroll } from "@/lib/mtm/payroll-store"

export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    return attendanceRequestResponse(await reopenPayroll(documentsReviewer(auth), await readSmallJson(req, 4_096)))
  } catch (error) { return documentsFailure(error) }
})
