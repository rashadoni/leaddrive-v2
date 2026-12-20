/**
 * Personnel → «Sənədlər» → «Hamıya göndər» (src/lib/mtm/employee-document-batch-store.ts).
 * GET — who it can go to and the company's templates; POST — send one PDF to each person chosen, a copy of their
 * own: a template the company keeps (JSON) or a file (a form with `file` and `input`). All of them or none.
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"
import { actorOf } from "@/lib/sign-docs/server"
import { readBatchChoices, sendEmployeeBatch } from "@/lib/mtm/employee-document-batch-store"
import { documentsFailure, documentsReviewer, readDocumentSend } from "@/lib/mtm/employee-documents-http"

export const GET = withMtmAttendanceAuth("read", async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readBatchChoices(documentsReviewer(auth)))
  } catch (error) { return documentsFailure(error) }
})

export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    const reviewer = documentsReviewer(auth)
    const { input, file } = await readDocumentSend(req)
    return attendanceRequestResponse(await sendEmployeeBatch(reviewer, input, file, { baseUrl: signingBaseUrl(req), actor: actorOf(req, auth) }), 201)
  } catch (error) { return documentsFailure(error) }
})
