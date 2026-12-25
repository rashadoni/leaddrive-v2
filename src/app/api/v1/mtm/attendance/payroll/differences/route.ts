/** What an approved month would be now goes to the next open month as a difference. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { payDifferences } from "@/lib/mtm/payroll-store"

export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    return attendanceRequestResponse(await payDifferences(documentsReviewer(auth), await readSmallJson(req, 262_144)))
  } catch (error) { return documentsFailure(error) }
})
