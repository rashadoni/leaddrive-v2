/**
 * «Maaşlar» (src/lib/mtm/employment-changes-store.ts): GET — everybody who works and what they earn today; POST — write
 * down the first salary of one person or many at once, with nothing to sign.
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { readPayRoster, writeFirstPay } from "@/lib/mtm/employment-changes-store"

export const GET = withMtmAttendanceAuth("read", async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readPayRoster(documentsReviewer(auth)))
  } catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    return attendanceRequestResponse(await writeFirstPay(documentsReviewer(auth), await readSmallJson(req, 65_536)), 201)
  } catch (error) { return documentsFailure(error) }
})
