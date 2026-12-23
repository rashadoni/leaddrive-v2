/** Personnel → «Vəzifələr» → one position: PATCH — change it (the cards follow a new name); DELETE — put it away. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { archivePosition, savePosition } from "@/lib/mtm/positions-store"

const NOT_FOUND = "MTM_ATTENDANCE_POSITION_NOT_FOUND"
export const PATCH = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    return attendanceRequestResponse(await savePosition(documentsReviewer(auth), await paramOf(context, "id", NOT_FOUND), await readSmallJson(req)))
  } catch (error) { return documentsFailure(error) }
})
export const DELETE = withMtmAttendanceAuth("write", async (_req, auth, context) => {
  try {
    return attendanceRequestResponse(await archivePosition(documentsReviewer(auth), await paramOf(context, "id", NOT_FOUND)))
  } catch (error) { return documentsFailure(error) }
})
