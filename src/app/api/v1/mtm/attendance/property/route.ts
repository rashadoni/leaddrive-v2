/** Personnel → «Əmlak»: everything the company has given out and who has it (src/lib/mtm/employee-property-store.ts). */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer } from "@/lib/mtm/employee-documents-http"
import { readPropertyBook } from "@/lib/mtm/employee-property-store"

export const GET = withMtmAttendanceAuth("read", async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readPropertyBook(documentsReviewer(auth)))
  } catch (error) { return documentsFailure(error) }
})
