/** The act of what the person has: GET — to look at or print, POST — sent to both to sign by the link. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"
import { actorOf } from "@/lib/sign-docs/server"
import { documentsFailure, documentsReviewer, fileResponse, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { openPropertyAct, sendPropertyAct } from "@/lib/mtm/employee-property-store"

const NOT_FOUND = "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND"
export const GET = withMtmAttendanceAuth("read", async (req, auth, context) => {
  try {
    const file = await openPropertyAct(documentsReviewer(auth), await paramOf(context, "agentId", NOT_FOUND))
    return fileResponse(file.bytes, "application/pdf", file.fileName, new URL(req.url).searchParams.get("download") !== "1")
  } catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), agentId = await paramOf(context, "agentId", NOT_FOUND)
    return attendanceRequestResponse(await sendPropertyAct(reviewer, agentId, await readSmallJson(req), { baseUrl: signingBaseUrl(req), actor: actorOf(req, auth) }), 201)
  } catch (error) { return documentsFailure(error) }
})
