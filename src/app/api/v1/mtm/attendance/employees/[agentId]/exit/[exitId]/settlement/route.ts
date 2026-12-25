/**
 * «Son haqq-hesab» of an order of leaving (src/lib/mtm/final-settlement-store.ts). GET — what the CRM fills in and what is
 * saved; POST — save the calculation, or `{ clear: true }` to leave the sums to the accountant.
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, paramOf, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { readSettlementPage, saveSettlement } from "@/lib/mtm/final-settlement-store"

export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try {
    return attendanceRequestResponse(await readSettlementPage(documentsReviewer(auth), await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND"), await paramOf(context, "exitId", "MTM_ATTENDANCE_EXIT_NOT_FOUND")))
  } catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    return attendanceRequestResponse(await saveSettlement(documentsReviewer(auth), await paramOf(context, "agentId", "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND"), await paramOf(context, "exitId", "MTM_ATTENDANCE_EXIT_NOT_FOUND"), await readSmallJson(req)))
  } catch (error) { return documentsFailure(error) }
})
