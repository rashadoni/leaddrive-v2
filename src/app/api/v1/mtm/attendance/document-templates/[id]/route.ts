/** Personnel → «Sizin şablonlar» → one template: GET — its PDF to look at; DELETE — no longer kept. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { openSavedTemplate, removeSavedTemplate } from "@/lib/mtm/employee-doc-templates-store"
import { documentsFailure, documentsReviewer, fileResponse, paramOf } from "@/lib/mtm/employee-documents-http"

export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), id = await paramOf(context, "id", "MTM_ATTENDANCE_TEMPLATE_NOT_FOUND")
    const template = await openSavedTemplate(reviewer, id)
    return fileResponse(template.bytes, "application/pdf", template.fileName, true)
  } catch (error) { return documentsFailure(error) }
})

export const DELETE = withMtmAttendanceAuth("write", async (_req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), id = await paramOf(context, "id", "MTM_ATTENDANCE_TEMPLATE_NOT_FOUND")
    return attendanceRequestResponse(await removeSavedTemplate(reviewer, id))
  } catch (error) { return documentsFailure(error) }
})
