/** Personnel → «Əmək haqqı»: a month of pay as it stands now, or as it was approved (src/lib/mtm/payroll-store.ts). */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer } from "@/lib/mtm/employee-documents-http"
import { mayWriteFinance } from "@/lib/mtm/payroll-finance"
import { readPayrollPage } from "@/lib/mtm/payroll-store"

export const GET = withMtmAttendanceAuth("read", async (req, auth) => {
  try {
    const page = await readPayrollPage(documentsReviewer(auth), req.nextUrl.searchParams.get("month"))
    return attendanceRequestResponse({ ...page, finance: await mayWriteFinance(auth) })
  } catch (error) { return documentsFailure(error) }
})
