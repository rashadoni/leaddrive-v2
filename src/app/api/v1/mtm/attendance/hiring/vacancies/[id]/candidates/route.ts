/** A candidate written in by whoever took the call: JSON, or a form with the resume. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, paramOf } from "@/lib/mtm/employee-documents-http"
import { VACANCY_NOT_FOUND, readCandidateForm } from "@/lib/mtm/hiring-http"
import { addCandidate } from "@/lib/mtm/hiring-store"

export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), id = await paramOf(context, "id", VACANCY_NOT_FOUND), { input, file } = await readCandidateForm(req)
    return attendanceRequestResponse(await addCandidate(reviewer, id, input, file))
  } catch (error) { return documentsFailure(error) }
})
