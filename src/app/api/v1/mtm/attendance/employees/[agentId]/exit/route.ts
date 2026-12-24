/**
 * An employee's card → «İşdən çıxma» (src/lib/mtm/employment-exits-store.ts). GET — the order ahead or the one the person
 * left by, and what a new one starts with; POST — write the order: sent to sign, or to be signed on paper.
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"
import { actorOf } from "@/lib/sign-docs/server"
import { documentsFailure, documentsReviewer, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { createEmploymentExit, readExitPage } from "@/lib/mtm/employment-exits-store"

const NOT_FOUND = "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND"
export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try {
    return attendanceRequestResponse(await readExitPage(documentsReviewer(auth), await paramOf(context, "agentId", NOT_FOUND)))
  } catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), agentId = await paramOf(context, "agentId", NOT_FOUND)
    return attendanceRequestResponse(await createEmploymentExit(reviewer, agentId, await readSmallJson(req), { baseUrl: signingBaseUrl(req), actor: actorOf(req, auth) }), 201)
  } catch (error) { return documentsFailure(error) }
})
