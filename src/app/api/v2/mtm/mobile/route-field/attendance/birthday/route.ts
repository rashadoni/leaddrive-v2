import { withMobileRls } from "@/lib/with-mobile-rls"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { setOwnBirthdayHidden } from "@/lib/mtm/announcements-store"

/** In Time, as in the kabinet: the person hides their birthday from colleagues, or shows it again (`{ hidden }`). */
export const POST = withMobileRls(async (req, auth) => {
  try {
    const body = await readJsonRequestWithinLimit(req, 256)
    const hidden = body.ok && body.value && typeof body.value === "object" ? (body.value as Record<string, unknown>).hidden : undefined
    if (typeof hidden !== "boolean") throw new AttendanceRequestError("KABINET_INVALID", 400)
    return attendanceRequestResponse(await setOwnBirthdayHidden({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }, hidden))
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
