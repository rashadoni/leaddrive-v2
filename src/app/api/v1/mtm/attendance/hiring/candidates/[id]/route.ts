/** One candidate: their card (GET), a step (POST `{ action, … }`), the note, the stars and a mistake put right (PATCH), erased for good (DELETE). */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { CANDIDATE_NOT_FOUND } from "@/lib/mtm/hiring-http"
import { changeCandidate, readCandidateCard, removeCandidate, stepCandidate } from "@/lib/mtm/hiring-store"

export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try {
    return attendanceRequestResponse(await readCandidateCard(documentsReviewer(auth), await paramOf(context, "id", CANDIDATE_NOT_FOUND)))
  } catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const id = await paramOf(context, "id", CANDIDATE_NOT_FOUND)
    return attendanceRequestResponse(await stepCandidate(documentsReviewer(auth), id, await readSmallJson(req)))
  } catch (error) { return documentsFailure(error) }
})
export const PATCH = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const id = await paramOf(context, "id", CANDIDATE_NOT_FOUND)
    return attendanceRequestResponse(await changeCandidate(documentsReviewer(auth), id, await readSmallJson(req)))
  } catch (error) { return documentsFailure(error) }
})
export const DELETE = withMtmAttendanceAuth("write", async (_req, auth, context) => {
  try {
    return attendanceRequestResponse(await removeCandidate(documentsReviewer(auth), await paramOf(context, "id", CANDIDATE_NOT_FOUND)))
  } catch (error) { return documentsFailure(error) }
})
