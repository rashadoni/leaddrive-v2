import { withMobileRls } from "@/lib/with-mobile-rls"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { readTeamToday } from "@/lib/mtm/kabinet/lead"

/**
 * «Komandam bu gün» in the Time app: a manager's people today, as far as the manager's CRM login may read them — the
 * kabinet's own store. The requests waiting for the manager are Time's own approvals (/api/v1/mtm/mobile/manager/approvals).
 */
export const GET = withMobileRls(async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readTeamToday({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }))
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
