/** Personnel → «Sənədlər» → one sending «Hamıya göndər»: each of its people and where their copy is. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { readEmployeeBatch } from "@/lib/mtm/employee-document-batch-store"
import { documentsFailure, documentsReviewer, paramOf } from "@/lib/mtm/employee-documents-http"

export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), batchId = await paramOf(context, "batchId", "MTM_ATTENDANCE_BATCH_NOT_FOUND")
    return attendanceRequestResponse(await readEmployeeBatch(reviewer, batchId))
  } catch (error) { return documentsFailure(error) }
})
