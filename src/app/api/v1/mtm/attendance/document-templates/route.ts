/**
 * Personnel → «Sənədlər» → «Sizin şablonlar»: PDFs the company keeps to send to employees again
 * (src/lib/mtm/employee-doc-templates-store.ts). GET — the list; POST — keep one (a form with `file` and `title`).
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { addSavedTemplate, listSavedTemplates } from "@/lib/mtm/employee-doc-templates-store"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { SIGN_FILE_MAX_BYTES } from "@/lib/sign-docs/pdf-file"
import { documentsFailure, documentsReviewer, readUpload } from "@/lib/mtm/employee-documents-http"

export const GET = withMtmAttendanceAuth("read", async (_req, auth) => {
  try {
    return attendanceRequestResponse({ templates: await listSavedTemplates(documentsReviewer(auth)) })
  } catch (error) { return documentsFailure(error) }
})

export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    const reviewer = documentsReviewer(auth)
    const upload = await readUpload(req, SIGN_FILE_MAX_BYTES)
    if (upload && "tooLarge" in upload) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_TEMPLATE_INVALID", "TOO_LARGE", 413)
    if (!upload?.file) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_TEMPLATE_INVALID", "NO_FILE")
    const title = upload.form.get("title")
    const row = await addSavedTemplate(reviewer, { bytes: Buffer.from(await upload.file.arrayBuffer()), fileName: upload.file.name, title: typeof title === "string" ? title : null })
    return attendanceRequestResponse(row, 201)
  } catch (error) { return documentsFailure(error) }
})
