/**
 * Personnel → «Əməkdaşlar» → «Şəxsi işlər» (src/lib/mtm/file-requests-store.ts). GET — who lacks what, who was asked, whose
 * answers wait for a check. POST — ask: `{ topics, agentIds, days, again? }`.
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { askForFiles, readFileRequestsPage } from "@/lib/mtm/file-requests-store"

export const GET = withMtmAttendanceAuth("read", async (_req, auth) => {
  try { return attendanceRequestResponse(await readFileRequestsPage(documentsReviewer(auth))) } catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try { return attendanceRequestResponse(await askForFiles(documentsReviewer(auth), await readSmallJson(req, 65_536)), 201) } catch (error) { return documentsFailure(error) }
})
