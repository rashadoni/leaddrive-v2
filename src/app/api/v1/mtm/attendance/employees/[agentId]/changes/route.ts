/**
 * An employee's card → «Maaş və keçirilmə» (src/lib/mtm/employment-changes-store.ts). GET — what is in force, what waits and
 * what was; POST — write a change: a transfer, a new salary, standing in for somebody. Sent to sign or to be signed on paper.
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"
import { actorOf } from "@/lib/sign-docs/server"
import { documentsFailure, documentsReviewer, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { createEmploymentChange, readEmploymentTerms } from "@/lib/mtm/employment-changes-store"

const NOT_FOUND = "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND"
export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try {
    return attendanceRequestResponse(await readEmploymentTerms(documentsReviewer(auth), await paramOf(context, "agentId", NOT_FOUND)))
  } catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), agentId = await paramOf(context, "agentId", NOT_FOUND)
    return attendanceRequestResponse(await createEmploymentChange(reviewer, agentId, await readSmallJson(req), { baseUrl: signingBaseUrl(req), actor: actorOf(req, auth) }), 201)
  } catch (error) { return documentsFailure(error) }
})
