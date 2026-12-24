/** A certificate somebody asked for: `{ action: "issue", … }` makes it, `{ action: "decline", reason }` says why not. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { documentsFailure, documentsReviewer, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { declineCertificate, issueCertificate } from "@/lib/mtm/certificates-store"

const NOT_FOUND = "MTM_ATTENDANCE_CERTIFICATE_NOT_FOUND"
export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), id = await paramOf(context, "id", NOT_FOUND), body = await readSmallJson(req), action = (body as { action?: unknown } | null)?.action
    if (action === "issue") return attendanceRequestResponse(await issueCertificate(reviewer, id, body))
    if (action === "decline") return attendanceRequestResponse(await declineCertificate(reviewer, id, body))
    throw new AttendanceRequestError(NOT_FOUND, 404)
  } catch (error) { return documentsFailure(error) }
})
