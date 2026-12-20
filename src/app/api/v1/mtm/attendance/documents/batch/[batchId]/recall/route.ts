/** Take back every copy of a sending «Hamıya göndər» still out; the links stop. Signed copies stay signed. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { actorOf } from "@/lib/sign-docs/server"
import { recallEmployeeBatch } from "@/lib/mtm/employee-document-batch-store"
import { documentsFailure, documentsReviewer, paramOf } from "@/lib/mtm/employee-documents-http"

export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), batchId = await paramOf(context, "batchId", "MTM_ATTENDANCE_BATCH_NOT_FOUND")
    return attendanceRequestResponse(await recallEmployeeBatch(reviewer, batchId, { actor: actorOf(req, auth) }))
  } catch (error) { return documentsFailure(error) }
})
