/**
 * What is done with an order of leaving: `send` — to sign, `paper` — both signed it on paper, `cancel` — the person stays,
 * `close` — the last day is today and the sign-in closes now, `handover` — a line of the list of what is handed over.
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"
import { actorOf } from "@/lib/sign-docs/server"
import { documentsFailure, documentsReviewer, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { cancelEmploymentExit, changeHandover, closeExitToday, resendExitOrder, signExitOnPaper } from "@/lib/mtm/employment-exits-store"

export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), agentId = await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND"), exitId = await paramOf(context, "exitId", "MTM_ATTENDANCE_EXIT_NOT_FOUND")
    const body = await readSmallJson(req), deps = { baseUrl: signingBaseUrl(req), actor: actorOf(req, auth) }, action = (body as { action?: unknown } | null)?.action
    if (action === "send") return attendanceRequestResponse(await resendExitOrder(reviewer, agentId, exitId, body, deps), 201)
    if (action === "paper") return attendanceRequestResponse(await signExitOnPaper(reviewer, agentId, exitId, body, deps))
    if (action === "cancel") return attendanceRequestResponse(await cancelEmploymentExit(reviewer, agentId, exitId, body, deps))
    if (action === "close") return attendanceRequestResponse(await closeExitToday(reviewer, agentId, exitId, {}))
    if (action === "handover") return attendanceRequestResponse(await changeHandover(reviewer, agentId, exitId, body))
    throw new AttendanceRequestError("MTM_ATTENDANCE_EXIT_INVALID", 400)
  } catch (error) { return documentsFailure(error) }
})
