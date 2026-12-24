/** What is done with a change: `send` — its paper to sign, `paper` — both signed it on paper, `cancel` — with a reason. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"
import { actorOf } from "@/lib/sign-docs/server"
import { documentsFailure, documentsReviewer, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { cancelEmploymentChange, resendEmploymentChange, signChangeOnPaper } from "@/lib/mtm/employment-changes-store"

export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), agentId = await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND"), changeId = await paramOf(context, "changeId", "MTM_ATTENDANCE_CHANGE_NOT_FOUND")
    const body = await readSmallJson(req), deps = { baseUrl: signingBaseUrl(req), actor: actorOf(req, auth) }, action = (body as { action?: unknown } | null)?.action
    if (action === "send") return attendanceRequestResponse(await resendEmploymentChange(reviewer, agentId, changeId, body, deps), 201)
    if (action === "paper") return attendanceRequestResponse(await signChangeOnPaper(reviewer, agentId, changeId, body, deps))
    if (action === "cancel") return attendanceRequestResponse(await cancelEmploymentChange(reviewer, agentId, changeId, body, deps))
    throw new AttendanceRequestError("MTM_ATTENDANCE_CHANGE_INVALID", 400)
  } catch (error) { return documentsFailure(error) }
})
