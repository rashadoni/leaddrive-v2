import { withMobileRls } from "@/lib/with-mobile-rls"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { readTeamApprovals } from "@/lib/mtm/kabinet/lead"

/**
 * «Təsdiq gözləyənlər» in the Time app: the requests of a manager's people that wait for this manager — the kabinet's
 * own store, that is the queue the CRM and the field app review (`listAttendanceRequestsForReview`).
 */
export const GET = withMobileRls(async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readTeamApprovals({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }))
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
