import { withMobileRls } from "@/lib/with-mobile-rls"
import { signingBaseUrl } from "@/lib/esign/signing-base-url"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { ownCopyLink } from "@/lib/mtm/kabinet/documents"

type Context = { params: Promise<{ id: string }> }

/**
 * The person's signed copy in the Time app: the signing page's own «download my copy» link, whole — the app opens it
 * in the phone's browser, which has no CRM address of its own to put in front of it.
 */
export const POST = withMobileRls<Context>(async (req, auth, ctx) => {
  try {
    const { id } = await ctx.params
    const link = await ownCopyLink({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }, id)
    return attendanceRequestResponse({ url: `${signingBaseUrl(req)}${link.url}` })
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
