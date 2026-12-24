/** A change's paper: the signed copy when it was signed by the code, else to print and sign. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { documentsFailure, documentsReviewer, fileResponse, paramOf } from "@/lib/mtm/employee-documents-http"
import { openChangePaper } from "@/lib/mtm/employment-changes-store"

export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try {
    const file = await openChangePaper(documentsReviewer(auth), await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND"), await paramOf(context, "changeId", "MTM_ATTENDANCE_CHANGE_NOT_FOUND"))
    return fileResponse(file.bytes, "application/pdf", file.fileName, true)
  } catch (error) { return documentsFailure(error) }
})
