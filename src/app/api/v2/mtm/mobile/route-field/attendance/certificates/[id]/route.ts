import { withMobileRls } from "@/lib/with-mobile-rls"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { withdrawCertificate } from "@/lib/mtm/certificates-store"

type Context = { params: Promise<{ id: string }> }

/** The person takes their own request back while HR have not decided. */
export const DELETE = withMobileRls<Context>(async (_req, auth, ctx) => {
  try {
    const { id } = await ctx.params
    return attendanceRequestResponse(await withdrawCertificate({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }, id))
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
