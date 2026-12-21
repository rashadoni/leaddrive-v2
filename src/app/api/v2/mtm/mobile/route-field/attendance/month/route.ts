import { withMobileRls } from "@/lib/with-mobile-rls"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { readOwnMonth } from "@/lib/mtm/kabinet/team"

/** «Tabelim» in the Time app: one month of the person's own timesheet — `?month=YYYY-MM`, this month by default. */
export const GET = withMobileRls(async (req, auth) => {
  try {
    const month = new URL(req.url).searchParams.get("month")
    if (month !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new AttendanceRequestError("KABINET_MONTH_INVALID", 400)
    return attendanceRequestResponse(await readOwnMonth({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }, month))
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
