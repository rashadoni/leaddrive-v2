/** The order of leaving as it would go. Nothing is written. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { documentsFailure, documentsReviewer, fileResponse, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { previewEmploymentExit } from "@/lib/mtm/employment-exits-store"

export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const file = await previewEmploymentExit(documentsReviewer(auth), await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND"), await readSmallJson(req))
    return fileResponse(file.bytes, "application/pdf", file.fileName, true)
  } catch (error) { return documentsFailure(error) }
})
