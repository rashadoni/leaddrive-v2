/** Add every position the employees' cards name and the list does not have yet. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer } from "@/lib/mtm/employee-documents-http"
import { addPositionsFromCards } from "@/lib/mtm/positions-store"

export const POST = withMtmAttendanceAuth("write", async (_req, auth) => {
  try {
    return attendanceRequestResponse(await addPositionsFromCards(documentsReviewer(auth)))
  } catch (error) { return documentsFailure(error) }
})
