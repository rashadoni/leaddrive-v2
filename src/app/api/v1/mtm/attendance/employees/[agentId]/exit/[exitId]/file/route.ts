/** A paper of leaving: `?what=order` (the signed copy once signed by the code), `settlement`, `handover`. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { documentsFailure, documentsReviewer, fileResponse, paramOf } from "@/lib/mtm/employee-documents-http"
import { EXIT_FILES, openExitFile } from "@/lib/mtm/employment-exits-store"

export const GET = withMtmAttendanceAuth("read", async (req, auth, context) => {
  try {
    const asked = new URL(req.url).searchParams.get("what"), what = EXIT_FILES.find((one) => one === asked)
    if (!what) throw new AttendanceRequestError("MTM_ATTENDANCE_EXIT_NOT_FOUND", 404)
    const file = await openExitFile(documentsReviewer(auth), await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND"), await paramOf(context, "exitId", "MTM_ATTENDANCE_EXIT_NOT_FOUND"), what)
    return fileResponse(file.bytes, "application/pdf", file.fileName, true)
  } catch (error) { return documentsFailure(error) }
})
