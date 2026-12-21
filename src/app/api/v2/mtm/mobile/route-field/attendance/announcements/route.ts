import { withMobileRls } from "@/lib/with-mobile-rls"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { readCompanyNews } from "@/lib/mtm/announcements-store"

/** «Elanlar və ad günləri» in the Time app: the kabinet's own answer, every announcement for the person today. */
export const GET = withMobileRls(async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readCompanyNews({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }, new Date(), { all: true }))
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
