import { withMobileRls } from "@/lib/with-mobile-rls"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { readKabinetPanel } from "@/lib/mtm/kabinet/panel"

/**
 * «Kabinetim» in the Time app: the same panel the kabinet draws (src/lib/mtm/kabinet/panel.ts), for the Time token.
 * One store for both, so the app and the kabinet never show the person two different figures.
 */
export const GET = withMobileRls(async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readKabinetPanel({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }))
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
