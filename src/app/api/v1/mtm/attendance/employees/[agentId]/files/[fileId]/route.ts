/** One of the person's files: opened (and written to the journal) or removed. Administrators and HR, signed in. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { openEmployeeFile, removeEmployeeFile } from "@/lib/mtm/employee-documents-store"
import { documentsFailure, documentsReviewer, fileResponse, paramOf } from "@/lib/mtm/employee-documents-http"

export const GET = withMtmAttendanceAuth("read", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth)
    const agentId = await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND"), fileId = await paramOf(context, "fileId", "MTM_ATTENDANCE_FILE_NOT_FOUND")
    const file = await openEmployeeFile(reviewer, agentId, fileId)
    return fileResponse(file.bytes, file.mimeType, file.downloadName, new URL(req.url).searchParams.get("download") !== "1")
  } catch (error) { return documentsFailure(error) }
})

export const DELETE = withMtmAttendanceAuth("write", async (_req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth)
    const agentId = await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND"), fileId = await paramOf(context, "fileId", "MTM_ATTENDANCE_FILE_NOT_FOUND")
    return attendanceRequestResponse(await removeEmployeeFile(reviewer, agentId, fileId))
  } catch (error) { return documentsFailure(error) }
})
