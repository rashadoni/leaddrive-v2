/** A candidate's resume: read (GET, `?download=1` saves it) and put in place of the old one (POST, a form with `file`). */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, fileResponse, paramOf } from "@/lib/mtm/employee-documents-http"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { CANDIDATE_NOT_FOUND, readCandidateForm } from "@/lib/mtm/hiring-http"
import { resumeShown } from "@/lib/mtm/hiring"
import { openResume, putResume } from "@/lib/mtm/hiring-store"

export const GET = withMtmAttendanceAuth("read", async (req, auth, context) => {
  try {
    const file = await openResume(documentsReviewer(auth), await paramOf(context, "id", CANDIDATE_NOT_FOUND))
    return fileResponse(file.bytes, file.mime, file.fileName, resumeShown(file.mime) && new URL(req.url).searchParams.get("download") !== "1")
  } catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), id = await paramOf(context, "id", CANDIDATE_NOT_FOUND), { file } = await readCandidateForm(req)
    if (!file) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_CANDIDATE_INVALID", "file:type")
    return attendanceRequestResponse(await putResume(reviewer, id, file))
  } catch (error) { return documentsFailure(error) }
})
