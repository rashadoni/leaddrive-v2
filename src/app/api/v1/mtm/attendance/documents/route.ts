/** Personnel → «Sənədlər»: every document sent to employees for signature, with the page's four numbers. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { readEmployeeDocuments } from "@/lib/mtm/employee-documents-store"
import { documentsFailure, documentsReviewer } from "@/lib/mtm/employee-documents-http"

export const GET = withMtmAttendanceAuth("read", async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readEmployeeDocuments(documentsReviewer(auth)))
  } catch (error) { return documentsFailure(error) }
})
