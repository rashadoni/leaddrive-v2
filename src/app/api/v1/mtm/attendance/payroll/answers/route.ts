/** One answer about one person's month, or the same plain answer for many. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { answerPayroll } from "@/lib/mtm/payroll-store"

export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    return attendanceRequestResponse(await answerPayroll(documentsReviewer(auth), await readSmallJson(req, 262_144)))
  } catch (error) { return documentsFailure(error) }
})
