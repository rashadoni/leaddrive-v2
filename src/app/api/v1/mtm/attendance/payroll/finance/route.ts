/** An approved month becomes draft payment orders in «Maliyyə»; only for whoever may write there. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { mayWriteFinance, preparePayrollOrders } from "@/lib/mtm/payroll-finance"

export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    const reviewer = documentsReviewer(auth)
    if (!(await mayWriteFinance(auth))) throw new AttendanceRequestError("MTM_ATTENDANCE_PAYROLL_FINANCE_FORBIDDEN", 403)
    return attendanceRequestResponse(await preparePayrollOrders(reviewer, ((await readSmallJson(req, 1_024)) as { month?: unknown } | null)?.month))
  } catch (error) { return documentsFailure(error) }
})
