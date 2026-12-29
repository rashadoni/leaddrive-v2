/** An approved month in the company's own «Mühasibat»: where it stands, and «Mühasibata yaz» (src/lib/mtm/payroll-to-books.ts). */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { readPayrollEntry, sendPayrollToBooks } from "@/lib/mtm/payroll-to-books"

export const GET = withMtmAttendanceAuth("read", async (req, auth) => {
  try { return attendanceRequestResponse(await readPayrollEntry(documentsReviewer(auth), req.nextUrl.searchParams.get("month"))) }
  catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try { return attendanceRequestResponse(await sendPayrollToBooks(documentsReviewer(auth), await readSmallJson(req, 1_024))) }
  catch (error) { return documentsFailure(error) }
})
