/** What the «Elanlar» routes share: the reviewer from the session, a refusal that names the field. */
import { NextResponse } from "next/server"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { attendancePrivateHeaders, attendanceRequestFailure } from "@/lib/mtm/attendance-request-http"
import { AnnouncementProblemError } from "@/lib/mtm/announcements-store"
import type { AttendanceAuth } from "@/lib/mtm/with-attendance-auth"

/** Signed-in people only: a key of the API does not write to the whole company. */
export function announcementsReviewer(auth: AttendanceAuth) {
  if (auth.principalType !== "session") throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_ADMIN_REQUIRED", 403)
  return { organizationId: auth.orgId, userId: auth.userId, principalType: auth.principalType }
}

export const announcementsFailure = (error: unknown) => error instanceof AnnouncementProblemError
  ? NextResponse.json({ error: error.code, code: error.code, field: error.problem.field, problem: error.problem.problem }, { status: error.status, headers: attendancePrivateHeaders })
  : attendanceRequestFailure(error)
