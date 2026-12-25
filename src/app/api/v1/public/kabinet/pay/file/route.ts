import { fileResponse } from "@/lib/mtm/employee-documents-http"
import { drawPayslip } from "@/lib/mtm/payroll-paper"
import { openOwnPayslip } from "@/lib/mtm/payroll-store"
import { withKabinet } from "@/lib/mtm/kabinet/session"

/** The person's own payslip of a month as a PDF. */
export const GET = withKabinet(async (req, self) => {
  const { run, slip } = await openOwnPayslip(self, req.nextUrl.searchParams.get("month")), file = drawPayslip(run, slip)
  return fileResponse(file.bytes, "application/pdf", file.fileName, false)
})
