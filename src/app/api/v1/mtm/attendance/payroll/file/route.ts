/** A file of an approved month or advance: the bank's list, the sheet people sign, one person's payslip, the lines for the books. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { documentsFailure, documentsReviewer, fileResponse } from "@/lib/mtm/employee-documents-http"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { openApprovedRun } from "@/lib/mtm/payroll-store"
import { buildBooksFile, readPayrollBooksSetting } from "@/lib/mtm/payroll-books-store"
import { buildBankList, drawPayslip, drawPaySheet } from "@/lib/mtm/payroll-paper"

export const GET = withMtmAttendanceAuth("read", async (req, auth) => {
  try {
    const params = req.nextUrl.searchParams, what = params.get("what"), agentId = params.get("agentId") ?? undefined, kind = params.get("run") === "advance" ? "advance" as const : "month" as const
    if (what !== "bank" && what !== "sheet" && !(what === "books" && kind === "month") && !(what === "slip" && agentId && kind === "month")) throw new AttendanceRequestError("MTM_ATTENDANCE_PAYROLL_NOT_FOUND", 404)
    const run = await openApprovedRun(documentsReviewer(auth), { month: params.get("month"), kind, file: what === "books" && params.get("names") === "1" ? "books-names" : what, agentId: what === "slip" ? agentId : undefined })
    const file = what === "bank" ? await buildBankList(run) : what === "books" ? await buildBooksFile(run, await readPayrollBooksSetting(auth.orgId), params.get("names") === "1") : what === "sheet" ? drawPaySheet(run) : drawPayslip(run, run.slips.find((one) => one.agentId === agentId)!.slip)
    return fileResponse(file.bytes, what === "bank" || what === "books" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/pdf", file.fileName, what !== "bank" && what !== "books" && params.get("inline") === "1")
  } catch (error) { return documentsFailure(error) }
})
