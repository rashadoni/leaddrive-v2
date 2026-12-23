/** Send the current job description to everyone on the position who has neither signed it nor has it now. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"
import { actorOf } from "@/lib/sign-docs/server"
import { documentsFailure, documentsReviewer, paramOf } from "@/lib/mtm/employee-documents-http"
import { sendInstruction } from "@/lib/mtm/positions-store"

export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    return attendanceRequestResponse(await sendInstruction(documentsReviewer(auth), await paramOf(context, "id", "MTM_ATTENDANCE_POSITION_NOT_FOUND"), { baseUrl: signingBaseUrl(req), actor: actorOf(req, auth) }), 201)
  } catch (error) { return documentsFailure(error) }
})
