/** An approved month as lines for the books: what each unit does, the accounts, the lines (src/lib/mtm/payroll-books-store.ts). */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { readPayrollBooks, savePayrollBooks } from "@/lib/mtm/payroll-books-store"

export const GET = withMtmAttendanceAuth("read", async (req, auth) => {
  try { return attendanceRequestResponse(await readPayrollBooks(documentsReviewer(auth), req.nextUrl.searchParams.get("month"))) }
  catch (error) { return documentsFailure(error) }
})
export const PUT = withMtmAttendanceAuth("write", async (req, auth) => {
  try { return attendanceRequestResponse(await savePayrollBooks(documentsReviewer(auth), await readSmallJson(req, 32_768))) }
  catch (error) { return documentsFailure(error) }
})
