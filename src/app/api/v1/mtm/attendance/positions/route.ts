/**
 * Personnel → «Vəzifələr» (src/lib/mtm/positions-store.ts). GET — the list with who holds each place, the positions the
 * cards name and the list does not, the salaries for those who may see them; POST — a new position.
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { readPositionsPage, savePosition } from "@/lib/mtm/positions-store"

export const GET = withMtmAttendanceAuth("read", async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readPositionsPage(documentsReviewer(auth)))
  } catch (error) { return documentsFailure(error) }
})

export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    return attendanceRequestResponse(await savePosition(documentsReviewer(auth), null, await readSmallJson(req)), 201)
  } catch (error) { return documentsFailure(error) }
})
