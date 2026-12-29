/** «Xatırlat»: a push to Time, not more often than once a day. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, paramOf } from "@/lib/mtm/employee-documents-http"
import { remindFileRequest } from "@/lib/mtm/file-requests-store"

export const POST = withMtmAttendanceAuth("write", async (_req, auth, context) => {
  try { return attendanceRequestResponse(await remindFileRequest(documentsReviewer(auth), await paramOf(context, "id", "MTM_ATTENDANCE_FILE_REQUEST_NOT_FOUND"))) } catch (error) { return documentsFailure(error) }
})
