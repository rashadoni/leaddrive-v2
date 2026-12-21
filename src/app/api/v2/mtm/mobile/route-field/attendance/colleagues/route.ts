import { withMobileRls } from "@/lib/with-mobile-rls"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { readColleagues } from "@/lib/mtm/kabinet/team"

/** «Əməkdaşlar» in the Time app: the company's employees and the work phones HR wrote — never a sign-in number. */
export const GET = withMobileRls(async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readColleagues({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }))
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
