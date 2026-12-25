/** The company's days and sector, or the pay day of this month. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { setPayrollMonth } from "@/lib/mtm/payroll-store"

export const PUT = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    return attendanceRequestResponse(await setPayrollMonth(documentsReviewer(auth), await readSmallJson(req, 4_096)))
  } catch (error) { return documentsFailure(error) }
})
