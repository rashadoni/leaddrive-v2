/** The advance of a month: who gets how much. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { giveAdvance } from "@/lib/mtm/payroll-store"

export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    return attendanceRequestResponse(await giveAdvance(documentsReviewer(auth), await readSmallJson(req, 524_288)))
  } catch (error) { return documentsFailure(error) }
})
