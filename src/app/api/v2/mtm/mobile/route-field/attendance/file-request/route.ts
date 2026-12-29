import { withMobileRls } from "@/lib/with-mobile-rls"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure } from "@/lib/mtm/employee-documents-http"
import { postOwnFile, putOwnAnswer } from "@/lib/mtm/file-requests-http"
import { readOwnFileQuestions } from "@/lib/mtm/file-requests-store"

/** The questions about the person's own file in the Time app: the kabinet's own answers and refusals. */
const self = (auth: { orgId: string; agentId: string; role: string }) => ({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role })
export const GET = withMobileRls(async (_req, auth) => {
  try { return attendanceRequestResponse(await readOwnFileQuestions(self(auth))) } catch (error) { return documentsFailure(error) }
}, { requiredCapability: "personnel" })
export const PUT = withMobileRls(async (req, auth) => {
  try { return attendanceRequestResponse(await putOwnAnswer(self(auth), req)) } catch (error) { return documentsFailure(error) }
}, { requiredCapability: "personnel" })
export const POST = withMobileRls(async (req, auth) => {
  try { return attendanceRequestResponse(await postOwnFile(self(auth), req)) } catch (error) { return documentsFailure(error) }
}, { requiredCapability: "personnel" })
