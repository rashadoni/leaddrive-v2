/**
 * A position's job description: GET — the current text and its versions; PUT — a new version, the text (JSON) or the
 * company's own PDF (a form with `file`).
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, paramOf, readDocumentSend } from "@/lib/mtm/employee-documents-http"
import { readInstructions, saveInstruction } from "@/lib/mtm/positions-store"

const NOT_FOUND = "MTM_ATTENDANCE_POSITION_NOT_FOUND"
export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try {
    return attendanceRequestResponse(await readInstructions(documentsReviewer(auth), await paramOf(context, "id", NOT_FOUND)))
  } catch (error) { return documentsFailure(error) }
})
export const PUT = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), { input, file } = await readDocumentSend(req, 65_536)
    return attendanceRequestResponse(await saveInstruction(reviewer, await paramOf(context, "id", NOT_FOUND), input, file))
  } catch (error) { return documentsFailure(error) }
})
