/** Personnel → «Elanlar»: change one announcement (PATCH) or delete it (DELETE). */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { deleteAnnouncement, saveAnnouncement } from "@/lib/mtm/announcements-store"
import { announcementsFailure, announcementsReviewer } from "@/lib/mtm/announcements-http"
import { paramOf } from "@/lib/mtm/employee-documents-http"

export const PATCH = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const id = await paramOf(context, "id", "MTM_ATTENDANCE_ANNOUNCEMENT_NOT_FOUND")
    const body = await readJsonRequestWithinLimit(req, 16_384)
    return attendanceRequestResponse(await saveAnnouncement(announcementsReviewer(auth), id, body.ok ? body.value : null))
  } catch (error) { return announcementsFailure(error) }
})

export const DELETE = withMtmAttendanceAuth("write", async (_req, auth, context) => {
  try {
    await deleteAnnouncement(announcementsReviewer(auth), await paramOf(context, "id", "MTM_ATTENDANCE_ANNOUNCEMENT_NOT_FOUND"))
    return attendanceRequestResponse({ deleted: true })
  } catch (error) { return announcementsFailure(error) }
})
