import { withMobileRls } from "@/lib/with-mobile-rls"
import { attendanceRequestFailure } from "@/lib/mtm/attendance-request-http"
import { fileResponse } from "@/lib/mtm/employee-documents-http"
import { drawPayslip } from "@/lib/mtm/payroll-paper"
import { openOwnPayslip } from "@/lib/mtm/payroll-store"

/** The person's own payslip of a month, for the Time app to save. */
export const GET = withMobileRls(async (req, auth) => {
  try {
    const { run, slip } = await openOwnPayslip({ organizationId: auth.orgId, agentId: auth.agentId, role: auth.role }, req.nextUrl.searchParams.get("month")), file = drawPayslip(run, slip)
    return fileResponse(file.bytes, "application/pdf", file.fileName, false)
  } catch (error) { return attendanceRequestFailure(error) }
}, { requiredCapability: "personnel" })
