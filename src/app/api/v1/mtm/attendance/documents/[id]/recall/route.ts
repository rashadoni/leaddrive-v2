/** Take a document back while it is out: every link stops. HR do not take back documents on their own card. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { actorOf } from "@/lib/sign-docs/server"
import { recallEmployeeDocument } from "@/lib/mtm/employee-documents-store"
import { documentsFailure, documentsReviewer, paramOf } from "@/lib/mtm/employee-documents-http"

export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), documentId = await paramOf(context, "id", "MTM_ATTENDANCE_DOCUMENT_NOT_FOUND")
    return attendanceRequestResponse(await recallEmployeeDocument(reviewer, documentId, { actor: actorOf(req, auth) }))
  } catch (error) { return documentsFailure(error) }
})
