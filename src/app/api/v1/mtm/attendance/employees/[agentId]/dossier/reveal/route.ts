import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { revealEmployeeDossierSecrets } from "@/lib/mtm/employee-dossier-store"

type Context = { params: Promise<{ agentId: string }> }

/**
 * «Show» on an employee's personal file: the whole FİN, document number and insurance number, to the
 * administrator or HR who pressed it. A POST, not a GET: every answer writes a line in the journal, and
 * nothing may fetch it ahead of the person.
 */
export const POST = withMtmAttendanceAuth("write", async (_req, auth, context) => {
  try {
    if (auth.principalType !== "session") throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_ADMIN_REQUIRED", 403)
    const agentId = (await (context as Context).params)?.agentId
    if (typeof agentId !== "string" || !agentId || agentId.length > 191) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
    return attendanceRequestResponse(await revealEmployeeDossierSecrets({ organizationId: auth.orgId, userId: auth.userId, principalType: auth.principalType }, agentId))
  } catch (error) { return attendanceRequestFailure(error) }
})
