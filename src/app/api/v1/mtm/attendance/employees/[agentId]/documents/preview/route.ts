/**
 * Personnel → an employee's card → «Sənəd göndər» → a ready template, as it would go: the PDF to look at before
 * sending (src/lib/mtm/employee-documents-store.ts, `previewEmployeeTemplate`). Nothing is written.
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { previewEmployeeTemplate } from "@/lib/mtm/employee-documents-store"
import { documentsFailure, documentsReviewer, fileResponse, paramOf, readDocumentSend } from "@/lib/mtm/employee-documents-http"

export const POST = withMtmAttendanceAuth("read", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), agentId = await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND")
    const { input } = await readDocumentSend(req)
    const paper = await previewEmployeeTemplate(reviewer, agentId, input)
    return fileResponse(paper.bytes, "application/pdf", paper.fileName, true)
  } catch (error) { return documentsFailure(error) }
})
