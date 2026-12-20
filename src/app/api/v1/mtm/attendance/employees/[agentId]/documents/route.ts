/**
 * Personnel → an employee's card → «Sənədlər» → documents sent for signature (src/lib/mtm/employee-documents-store.ts).
 * GET — what was sent to this person and what the send panel offers; POST — send one: a leave order already issued
 * or a ready template filled in (JSON), a template the company keeps (JSON) or a PDF (a form with `file` and
 * `input`). The signing is «İmzalar»'s: a link and a code in WhatsApp.
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"
import { actorOf } from "@/lib/sign-docs/server"
import { readEmployeeDocumentChoices, readEmployeeDocuments, sendEmployeeDocument } from "@/lib/mtm/employee-documents-store"
import { documentsFailure, documentsReviewer, paramOf, readDocumentSend } from "@/lib/mtm/employee-documents-http"

export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), agentId = await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND")
    const [sent, choices] = await Promise.all([readEmployeeDocuments(reviewer, { agentId }), readEmployeeDocumentChoices(reviewer, agentId)])
    return attendanceRequestResponse({ documents: sent.documents, ...choices })
  } catch (error) { return documentsFailure(error) }
})

export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), agentId = await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND")
    const { input, file } = await readDocumentSend(req)
    const sent = await sendEmployeeDocument(reviewer, agentId, input, file, { baseUrl: signingBaseUrl(req), actor: actorOf(req, auth) })
    return attendanceRequestResponse(sent, 201)
  } catch (error) { return documentsFailure(error) }
})
