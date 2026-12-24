/**
 * Personnel → «Yaxınlaşan müddətlər» (src/lib/mtm/personnel-deadlines-store.ts). GET — what is near, `?agentId=` one card's;
 * POST `{ agentId, kind, dueOn, closed }` — dealt with, or not yet after all.
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { closePersonnelDeadline, readPersonnelDeadlines } from "@/lib/mtm/personnel-deadlines-store"

export const GET = withMtmAttendanceAuth("read", async (req, auth) => {
  try {
    return attendanceRequestResponse(await readPersonnelDeadlines(documentsReviewer(auth), { agentId: new URL(req.url).searchParams.get("agentId") ?? undefined }))
  } catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    const reviewer = documentsReviewer(auth)
    return attendanceRequestResponse(await closePersonnelDeadline(reviewer, await readSmallJson(req)))
  } catch (error) { return documentsFailure(error) }
})
