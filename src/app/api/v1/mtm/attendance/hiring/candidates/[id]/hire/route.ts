/** Taking a candidate on: the employee's card filled in to be looked over (GET), and made (POST). */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { CANDIDATE_NOT_FOUND } from "@/lib/mtm/hiring-http"
import { hireCandidate, readHireChoices } from "@/lib/mtm/hiring-store"

export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try {
    return attendanceRequestResponse(await readHireChoices(documentsReviewer(auth), await paramOf(context, "id", CANDIDATE_NOT_FOUND)))
  } catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const id = await paramOf(context, "id", CANDIDATE_NOT_FOUND)
    return attendanceRequestResponse(await hireCandidate(documentsReviewer(auth), id, await readSmallJson(req)))
  } catch (error) { return documentsFailure(error) }
})
