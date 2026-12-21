import { withMobileRls } from "@/lib/with-mobile-rls"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { openOwnSigning } from "@/lib/mtm/kabinet/documents"

type Context = { params: Promise<{ id: string }> }

/**
 * «İmzala» in the Time app: a fresh link to the signing page for the person's own turn — the page every signer gets,
 * with the WhatsApp code where the document asks for it. The app opens it in the phone's browser.
 */
export const POST = withMobileRls<Context>(async (req, auth, ctx) => {
  try {
    const { id } = await ctx.params
    return attendanceRequestResponse(await openOwnSigning(req, { organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }, id, new Date(), "time"))
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
