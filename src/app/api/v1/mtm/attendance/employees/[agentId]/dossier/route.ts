import { NextResponse } from "next/server"
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { attendancePrivateHeaders, attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { EmployeeDossierProblemError, readEmployeeDossierView, saveEmployeeDossier } from "@/lib/mtm/employee-dossier-store"

type Context = { params: Promise<{ agentId: string }> }
const agentIdOf = async (context: unknown) => {
  const agentId = (await (context as Context).params)?.agentId
  if (typeof agentId !== "string" || !agentId || agentId.length > 191) throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
  return agentId
}
/** A refused file names the field to show the reason at; nothing else about it leaves the server. */
const failure = (error: unknown) => error instanceof EmployeeDossierProblemError
  ? NextResponse.json({ error: error.code, code: error.code, field: error.problem.field, problem: error.problem.code }, { status: error.status, headers: attendancePrivateHeaders })
  : attendanceRequestFailure(error)

/**
 * Personnel → an employee's card → the personal file (src/lib/mtm/employee-dossier.ts): the identity document,
 * family, education, military registration and the labour contract's terms. Administrators and HR, signed in.
 * The FİN, the document's number and the insurance number come back masked; `…/dossier/reveal` gives them whole.
 */
export const GET = withMtmAttendanceAuth("read", async (_req, auth, context) => {
  try {
    if (auth.principalType !== "session") throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_ADMIN_REQUIRED", 403)
    return attendanceRequestResponse(await readEmployeeDossierView({ organizationId: auth.orgId, userId: auth.userId, principalType: auth.principalType }, await agentIdOf(context)))
  } catch (error) { return failure(error) }
})
export const PUT = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    if (auth.principalType !== "session") throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_ADMIN_REQUIRED", 403)
    const body = await readJsonRequestWithinLimit(req, 32_768)
    if (!body.ok) throw new AttendanceRequestError("MTM_ATTENDANCE_DOSSIER_INVALID", body.reason === "too_large" ? 413 : 400)
    return attendanceRequestResponse(await saveEmployeeDossier({ organizationId: auth.orgId, userId: auth.userId, principalType: auth.principalType }, await agentIdOf(context), body.value))
  } catch (error) { return failure(error) }
})
