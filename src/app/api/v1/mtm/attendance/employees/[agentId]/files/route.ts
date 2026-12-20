/**
 * Personnel → an employee's card → «Sənədlər» → the person's files (src/lib/mtm/employee-documents-store.ts):
 * a copy of the identity card, a scanned contract. Administrators and HR, signed in. The bytes are sealed with
 * the organization's key; HR do not add or remove files on their own card.
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { EMPLOYEE_FILE_MAX_BYTES } from "@/lib/mtm/employee-documents"
import { addEmployeeFile, EmployeeDocumentProblemError, listEmployeeFiles } from "@/lib/mtm/employee-documents-store"
import { documentsFailure, documentsReviewer, paramOf, readUpload } from "@/lib/mtm/employee-documents-http"

export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try {
    return attendanceRequestResponse(await listEmployeeFiles(documentsReviewer(auth), await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND")))
  } catch (error) { return documentsFailure(error) }
})

export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), agentId = await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND")
    const upload = await readUpload(req, EMPLOYEE_FILE_MAX_BYTES)
    if (upload && "tooLarge" in upload) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_FILE_INVALID", "TOO_LARGE", 413)
    if (!upload?.file) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_FILE_INVALID", "NO_FILE")
    const title = upload.form.get("title")
    const row = await addEmployeeFile(reviewer, agentId, { bytes: Buffer.from(await upload.file.arrayBuffer()), fileName: upload.file.name, title: typeof title === "string" ? title : null })
    return attendanceRequestResponse(row, 201)
  } catch (error) { return documentsFailure(error) }
})
