/**
 * Personnel → «Elanlar»: HR's announcements and the coming birthdays (src/lib/mtm/announcements-store.ts).
 * GET — the page; POST — publish one.
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { readAnnouncementsPage, saveAnnouncement } from "@/lib/mtm/announcements-store"
import { announcementsFailure, announcementsReviewer } from "@/lib/mtm/announcements-http"

export const GET = withMtmAttendanceAuth("read", async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readAnnouncementsPage(announcementsReviewer(auth)))
  } catch (error) { return announcementsFailure(error) }
})

export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    const body = await readJsonRequestWithinLimit(req, 16_384)
    return attendanceRequestResponse(await saveAnnouncement(announcementsReviewer(auth), null, body.ok ? body.value : null), 201)
  } catch (error) { return announcementsFailure(error) }
})
