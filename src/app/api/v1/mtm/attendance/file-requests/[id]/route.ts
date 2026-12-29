/** One person's answers. GET — whole, for HR to compare with the document. POST — `{ sentAt, returned: [{ question, reason, note? }] }`. DELETE — stop asking. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { cancelFileRequest, decideFileRequest, readFileRequest } from "@/lib/mtm/file-requests-store"

const NOT_FOUND = "MTM_ATTENDANCE_FILE_REQUEST_NOT_FOUND"
export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try { return attendanceRequestResponse(await readFileRequest(documentsReviewer(auth), await paramOf(context, "id", NOT_FOUND))) } catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try { return attendanceRequestResponse(await decideFileRequest(documentsReviewer(auth), await paramOf(context, "id", NOT_FOUND), await readSmallJson(req))) } catch (error) { return documentsFailure(error) }
})
export const DELETE = withMtmAttendanceAuth("write", async (_req, auth, context) => {
  try { return attendanceRequestResponse(await cancelFileRequest(documentsReviewer(auth), await paramOf(context, "id", NOT_FOUND))) } catch (error) { return documentsFailure(error) }
})
