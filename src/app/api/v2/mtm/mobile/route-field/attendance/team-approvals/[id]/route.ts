import { z } from "zod"
import { withMobileRls } from "@/lib/with-mobile-rls"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { decideTeamRequest } from "@/lib/mtm/kabinet/lead"

type Context = { params: Promise<{ id: string }> }

/** «Təsdiqlə» / «Rədd et» in the Time app: `{ decision, version, note }`, decided exactly as in the kabinet and the CRM. */
export const POST = withMobileRls<Context>(async (req, auth, ctx) => {
  try {
    const { id } = await ctx.params
    if (!z.string().uuid().safeParse(id).success) throw new AttendanceRequestError("MTM_ATTENDANCE_REQUEST_NOT_FOUND", 404)
    const body = await readJsonRequestWithinLimit(req, 8_192)
    if (!body.ok) throw new AttendanceRequestError("MTM_ATTENDANCE_DECISION_INVALID", body.reason === "too_large" ? 413 : 400)
    return attendanceRequestResponse(await decideTeamRequest({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }, id, body.value))
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
