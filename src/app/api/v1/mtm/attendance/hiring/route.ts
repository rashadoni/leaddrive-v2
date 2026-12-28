/** Personnel → «Vakansiyalar»: who waits today and every open vacancy; POST opens one (src/lib/mtm/hiring-store.ts). */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { readHiringPage, saveVacancy } from "@/lib/mtm/hiring-store"

export const GET = withMtmAttendanceAuth("read", async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readHiringPage(documentsReviewer(auth)))
  } catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    return attendanceRequestResponse(await saveVacancy(documentsReviewer(auth), null, await readSmallJson(req)))
  } catch (error) { return documentsFailure(error) }
})
