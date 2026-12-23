/** Who sees salaries: HR and administrators, or administrators alone. An administrator's to say. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { setPayAdminOnly } from "@/lib/mtm/positions-store"

export const PUT = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    return attendanceRequestResponse(await setPayAdminOnly(documentsReviewer(auth), await readSmallJson(req)))
  } catch (error) { return documentsFailure(error) }
})
