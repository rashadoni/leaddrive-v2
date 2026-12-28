/** What a vacancy is chosen from: the staffing table with its empty places, and who may lead it. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer } from "@/lib/mtm/employee-documents-http"
import { readVacancyChoices } from "@/lib/mtm/hiring-store"

export const GET = withMtmAttendanceAuth("read", async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readVacancyChoices(documentsReviewer(auth)))
  } catch (error) { return documentsFailure(error) }
})
