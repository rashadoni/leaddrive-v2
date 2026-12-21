import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"

/** A file or a document refused for a reason the screen says in its own words; `detail` names who or what. */
export class EmployeeDocumentProblemError extends AttendanceRequestError {
  constructor(code: string, public readonly problem: string | null = null, status = 400, public readonly detail: Record<string, unknown> | null = null) { super(code, status) }
}
