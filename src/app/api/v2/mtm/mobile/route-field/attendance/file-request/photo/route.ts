import { withMobileRls } from "@/lib/with-mobile-rls"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, fileResponse } from "@/lib/mtm/employee-documents-http"
import { getOwnPhoto, postOwnPhoto } from "@/lib/mtm/file-requests-http"

/** The photograph of the document, taken in the Time app. */
const self = (auth: { orgId: string; agentId: string; role: string }) => ({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role })
export const GET = withMobileRls(async (req, auth) => {
  try { const photo = await getOwnPhoto(self(auth), req); return fileResponse(photo.bytes, photo.mimeType, photo.fileName, true) } catch (error) { return documentsFailure(error) }
}, { requiredCapability: "personnel" })
export const POST = withMobileRls(async (req, auth) => {
  try { return attendanceRequestResponse(await postOwnPhoto(self(auth), req)) } catch (error) { return documentsFailure(error) }
}, { requiredCapability: "personnel" })
