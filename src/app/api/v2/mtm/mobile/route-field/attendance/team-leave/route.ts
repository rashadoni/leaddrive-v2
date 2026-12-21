import { withMobileRls } from "@/lib/with-mobile-rls"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { readTeamLeave } from "@/lib/mtm/kabinet/team"

/** «Komandanın təqvimi» in the Time app: who of the person's department is on leave — leave only, no other reason. */
export const GET = withMobileRls(async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readTeamLeave({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }))
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
