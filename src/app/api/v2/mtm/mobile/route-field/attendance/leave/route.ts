import { withMobileRls } from "@/lib/with-mobile-rls"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { readOwnLeave } from "@/lib/mtm/leave-store"

/** The employee's own annual leave balance; with `from` and `to`, what that leave would leave of it. */
export const GET = withMobileRls(async (req, auth) => {
  try {
    return attendanceRequestResponse(await readOwnLeave({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }, Object.fromEntries(new URL(req.url).searchParams)))
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
