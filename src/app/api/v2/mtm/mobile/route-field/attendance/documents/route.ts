import { withMobileRls } from "@/lib/with-mobile-rls"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { readOwnDocuments } from "@/lib/mtm/kabinet/documents"

/** What waits for the person's signature, and what they have — the kabinet's own list, for the Time app. */
export const GET = withMobileRls(async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readOwnDocuments({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }))
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
