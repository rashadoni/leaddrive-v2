import { withMobileRls } from "@/lib/with-mobile-rls"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { askCertificate, readOwnCertificates } from "@/lib/mtm/certificates-store"

/** «Arayışlar» in the Time app: the kabinet's own answer and the kabinet's own request. */
export const GET = withMobileRls(async (_req, auth) => {
  try {
    return attendanceRequestResponse(await readOwnCertificates({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }))
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })

export const POST = withMobileRls(async (req, auth) => {
  try {
    const body = await readJsonRequestWithinLimit(req, 4_096)
    if (!body.ok) throw new AttendanceRequestError("MTM_ATTENDANCE_CERTIFICATE_INVALID", body.reason === "too_large" ? 413 : 400)
    return attendanceRequestResponse(await askCertificate({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }, body.value), 201)
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
