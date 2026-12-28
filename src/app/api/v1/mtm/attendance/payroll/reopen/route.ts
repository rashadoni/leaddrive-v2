/** An approved month, or an advance, opened again by an administrator; its entry leaves the books as well. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { reopenPayrollEverywhere } from "@/lib/mtm/payroll-to-books"

export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    return attendanceRequestResponse(await reopenPayrollEverywhere(documentsReviewer(auth), await readSmallJson(req, 4_096)))
  } catch (error) { return documentsFailure(error) }
})
