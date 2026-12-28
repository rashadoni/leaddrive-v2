/** One vacancy: its board (GET), its words (PUT), closed or opened again (POST `{ action: "close" | "reopen" }`). */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { documentsFailure, documentsReviewer, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { VACANCY_NOT_FOUND } from "@/lib/mtm/hiring-http"
import { closeVacancy, readVacancyBoard, saveVacancy } from "@/lib/mtm/hiring-store"

export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try {
    return attendanceRequestResponse(await readVacancyBoard(documentsReviewer(auth), await paramOf(context, "id", VACANCY_NOT_FOUND)))
  } catch (error) { return documentsFailure(error) }
})
export const PUT = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const id = await paramOf(context, "id", VACANCY_NOT_FOUND)
    return attendanceRequestResponse(await saveVacancy(documentsReviewer(auth), id, await readSmallJson(req)))
  } catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const id = await paramOf(context, "id", VACANCY_NOT_FOUND), action = (await readSmallJson(req) as { action?: unknown } | null)?.action
    if (action !== "close" && action !== "reopen") throw new AttendanceRequestError(VACANCY_NOT_FOUND, 404)
    return attendanceRequestResponse(await closeVacancy(documentsReviewer(auth), id, action === "close"))
  } catch (error) { return documentsFailure(error) }
})
