import { withMobileRls } from "@/lib/with-mobile-rls"
import { attendanceRequestFailure } from "@/lib/mtm/attendance-request-http"
import { fileResponse } from "@/lib/mtm/employee-documents-http"
import { openOwnCertificate } from "@/lib/mtm/certificates-store"

type Context = { params: Promise<{ id: string }> }

/** The person's own certificate with the company's signature and stamp, for the Time app to save. */
export const GET = withMobileRls<Context>(async (_req, auth, ctx) => {
  try {
    const { id } = await ctx.params, file = await openOwnCertificate({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }, id)
    return fileResponse(file.bytes, "application/pdf", file.fileName, false)
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
