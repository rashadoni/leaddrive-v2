/**
 * Personnel → an employee's card → «Sənədlər» → documents sent for signature (src/lib/mtm/employee-documents-store.ts).
 * GET — what was sent to this person and what the send panel offers; POST — send one: a leave order already issued
 * (JSON) or a PDF (a form with `file` and `input`). The signing is «İmzalar»'s: a link and a code in WhatsApp.
 */
import { NextRequest } from "next/server"
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"
import { actorOf } from "@/lib/sign-docs/server"
import { SIGN_FILE_MAX_BYTES } from "@/lib/sign-docs/pdf-file"
import { EmployeeDocumentProblemError, readEmployeeDocumentChoices, readEmployeeDocuments, sendEmployeeDocument } from "@/lib/mtm/employee-documents-store"
import { documentsFailure, documentsReviewer, paramOf, readUpload } from "@/lib/mtm/employee-documents-http"

export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), agentId = await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND")
    const [sent, choices] = await Promise.all([readEmployeeDocuments(reviewer, { agentId }), readEmployeeDocumentChoices(reviewer, agentId)])
    return attendanceRequestResponse({ documents: sent.documents, ...choices })
  } catch (error) { return documentsFailure(error) }
})

async function readSend(req: NextRequest): Promise<{ input: unknown; file: { bytes: Buffer; fileName: string } | null }> {
  if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    const upload = await readUpload(req, SIGN_FILE_MAX_BYTES)
    if (upload && "tooLarge" in upload) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_FILE", "TOO_LARGE", 413)
    if (!upload) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_INVALID")
    const raw = upload.form.get("input")
    let input: unknown = null
    try { input = typeof raw === "string" ? JSON.parse(raw) : null } catch { input = null }
    return { input, file: upload.file ? { bytes: Buffer.from(await upload.file.arrayBuffer()), fileName: upload.file.name } : null }
  }
  const body = await readJsonRequestWithinLimit(req, 8_192)
  if (!body.ok) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_INVALID", null, body.reason === "too_large" ? 413 : 400)
  return { input: body.value, file: null }
}

export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), agentId = await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND")
    const { input, file } = await readSend(req)
    const sent = await sendEmployeeDocument(reviewer, agentId, input, file, { baseUrl: signingBaseUrl(req), actor: actorOf(req, auth) })
    return attendanceRequestResponse(sent, 201)
  } catch (error) { return documentsFailure(error) }
})
