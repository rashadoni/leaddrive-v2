/** The document's PDF: the signed copy once everybody signed, the paper as sent before that. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { employeeDocumentFile } from "@/lib/mtm/employee-documents-store"
import { documentsFailure, documentsReviewer, fileResponse, paramOf } from "@/lib/mtm/employee-documents-http"

export const GET = withMtmAttendanceAuth("read", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), documentId = await paramOf(context, "id", "MTM_ATTENDANCE_DOCUMENT_NOT_FOUND")
    const file = await employeeDocumentFile(reviewer, documentId)
    return fileResponse(file.bytes, "application/pdf", file.fileName, new URL(req.url).searchParams.get("download") !== "1")
  } catch (error) { return documentsFailure(error) }
})
