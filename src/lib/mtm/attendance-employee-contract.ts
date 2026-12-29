import { z } from "zod"
import { isDateKey } from "@/lib/mtm/mobile-week"
import { isWholePhoneNumber } from "@/lib/phone-countries"
const id = z.string().trim().min(1).max(191)
const date = z.string().refine(isDateKey)
/** Where a person sits (owner, 2026-10-22): a department (departament) and a
 * section (şöbə, an MTM team) inside it, each picked or typed new by name.
 * `departmentId` absent = a tab opened before departments: the card keeps its own. */
const unitFields = { departmentId: id.nullable().optional(), newDepartmentName: z.string().trim().min(1).max(120).optional(),
  teamId: id.nullable(), newTeamName: z.string().trim().min(1).max(120).optional() }
const oneUnitEach = (unit: { departmentId?: string | null; newDepartmentName?: string; teamId?: string | null; newTeamName?: string }) =>
  !(unit.newTeamName && unit.teamId) && !(unit.newDepartmentName && unit.departmentId)
export type AttendanceUnitInput = { departmentId?: string | null; newDepartmentName?: string; teamId: string | null; newTeamName?: string }
export const AttendanceEmployeeEnrollmentSchema = z.object({ clientRequestId: z.string().uuid(), userId: id,
  teamId: id.nullable(), hireDate: date, reason: z.string().trim().min(3).max(1000) }).strict()
export const AttendanceEmploymentInputSchema = z.object({ clientRequestId: z.string().uuid(), agentId: id,
  kind: z.enum(["HIRE", "TERMINATION", "REHIRE"]), date, previousEventId: id.nullable(), reason: z.string().trim().min(3).max(1000) }).strict()
export const AttendanceParticipationInputSchema = z.object({ clientRequestId: z.string().uuid(), agentId: id,
  included: z.boolean(), previousEventId: id.nullable() }).strict()
/** Personnel → Employees → card: job title, department (an MTM team) and manager. */
export const ATTENDANCE_EMPLOYEE_POSITION_MAX = 120
/** Personnel number (tabel nömrəsi) on the timesheet and «Forma N-1t»; empty = none, absent = keep (a tab opened before the field). */
export const ATTENDANCE_PERSONNEL_NUMBER_MAX = 32
const personnelNumber = z.string().trim().max(ATTENDANCE_PERSONNEL_NUMBER_MAX).transform(value => value || null).nullable().optional()
export const AttendanceEmployeeCardSchema = z.object({ agentId: id,
  position: z.string().trim().max(ATTENDANCE_EMPLOYEE_POSITION_MAX).transform(value => value || null).nullable(),
  ...unitFields, managerId: id.nullable() }).strict()
  .refine(oneUnitEach, { path: ["teamId"] })
/** Card roles that see the requests of the people under them: a MANAGER through the
 * reporting line (territory-scope.ts), an ADMIN everywhere. A SUPERVISOR is scoped by
 * team, not by managerId, so naming one here would grant nothing. */
export const ATTENDANCE_MANAGER_ROLES = ["ADMIN", "MANAGER"] as const
/** Personnel → Employees → employee page (owner, 2026-10-16): one save for the
 * person and their work. Phone and email are how the person signs in; they are
 * sent only when the page offers them (see `loginEditable`). No password: the
 * person sets their own from a WhatsApp code. */
export const ATTENDANCE_PHONE_PATTERN = /^\+[1-9]\d{6,14}$/
/** The number colleagues call at work («Kabinetim» → «Əməkdaşlar»), not the sign-in phone: an office line, an
 * extension («daxili 105»). Empty = none; absent = keep (a tab opened before the field). */
export const ATTENDANCE_WORK_PHONE_MAX = 40
export const isWorkPhoneText = (value: string) => /\d/.test(value) && !/[\r\n<>]/.test(value)
const workPhone = z.string().trim().max(ATTENDANCE_WORK_PHONE_MAX).transform(value => value || null).nullable()
  .refine(value => value === null || isWorkPhoneText(value)).optional()
export const AttendanceEmployeeProfileSchema = z.object({
  name: z.string().trim().min(1).max(200),
  /** The WhatsApp number the person signs in by (a code comes there); spaces and dashes are dropped. */
  phone: z.string().transform(value => value.replace(/[\s\-()]/g, "")).pipe(z.string().regex(ATTENDANCE_PHONE_PATTERN).refine(isWholePhoneNumber)).optional(),
  email: z.union([z.literal("").transform(() => null), z.string().trim().toLowerCase().max(320).email(), z.null()]).optional(),
  position: z.string().trim().max(ATTENDANCE_EMPLOYEE_POSITION_MAX).transform(value => value || null).nullable(),
  personnelNumber,
  ...unitFields, managerId: id.nullable(),
  workPhone,
  /** Only while the employment history is empty: becomes its first HIRE. */
  hireDate: date.nullable().optional(),
}).strict().refine(oneUnitEach, { path: ["teamId"] })
/** A section (şöbə) and the department it belongs to, if any. */
export type AttendanceSection = { id: string; name: string; departmentId: string | null }
export type AttendanceDepartment = { id: string; name: string }
export type AttendanceEmployeeToday = { status: "STARTED" | "PAUSED" | "COMPLETED"; startedAt: string | null; completedAt: string | null }
export type AttendanceEmploymentHistoryItem = { id: string; kind: "HIRE" | "TERMINATION" | "REHIRE"; date: string; at: string; byName: string | null }
export type AttendanceEmployeeDetail = {
  timezone: string; today: string
  preparation?: import("@/lib/mtm/attendance-employee-preparation").AttendanceEmployeePreparation
  employee: { id: string; name: string; phone: string | null; email: string | null; role: string; status: string; loginEditable: boolean
    /** The CRM role behind the card; Personnel removes only its own office employees. */
    crmRole?: string | null
    position: string | null; personnelNumber: string | null; teamId: string | null; teamName: string | null; departmentId: string | null; departmentName: string | null; managerId: string | null
    /** The number colleagues call at work, shown in «Kabinetim» → «Əməkdaşlar»; not the sign-in phone. */
    workPhone: string | null
    included: boolean; participationVersion: string | null; history: AttendanceEmploymentHistoryItem[]; todayMark: AttendanceEmployeeToday | null }
  teams: AttendanceSection[]; departments: AttendanceDepartment[]; managers: Array<{ id: string; name: string; position: string | null }>
  month: { from: string; to: string; workedDays: number; workedSeconds: number; lateCount: number; absentCount: number; leaveDays: number; sickDays: number; isComplete: boolean } | null
}
/** The CRM role Personnel gives an office employee it adds: they see no module
 * (every one hidden) and sign in only to the MTM app. */
export const OFFICE_EMPLOYEE_CRM_ROLE = "viewer"
/** Personnel → employee page → remove (owner, 2026-10-16: «где удаление
 * сотрудников»). The rule the owner set for MTM agents on 2026-10-06: delete
 * only without work history; with history the person is let go instead. */
export const AttendanceEmployeeRemoveSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("DELETE") }).strict(),
  z.object({ mode: z.literal("DISMISS"), lastDay: date, reason: z.string().trim().min(3).max(1000) }).strict(),
])
export type AttendanceParticipationEvent = { id: string; agentId: string; included: boolean; effectiveAt: string }
export type AttendanceEmployeeDirectory = {
  users: Array<{ id: string; name: string; existingRole: string | null; existingTeamId: string | null; eligible: boolean }>
  teams: AttendanceSection[]; departments: AttendanceDepartment[]
  managers: Array<{ id: string; name: string; position: string | null }>
  employees: Array<{ id: string; name: string; role: string; teamName: string | null; departmentId: string | null; departmentName: string | null; status: string;
    position: string | null; personnelNumber?: string | null; teamId: string | null; managerId: string | null; phone?: string | null; todayMark?: AttendanceEmployeeToday | null;
    /** First time the person got into the phone app (set their password by the code or signed in); null = not yet. */
    timeSince?: string | null;
    included: boolean; participationVersion: string | null; includedFrom: string | null;
    history: Array<{ id: string; kind: "HIRE" | "TERMINATION" | "REHIRE"; date: string; at: string; byName: string | null }> }>
  timezone: string
  /** The company's code: the employees' «Kabinetim» link is `/kabinet/<code>` (src/lib/mtm/kabinet). */
  companySlug?: string | null
  /** People who open the program on a computer and take the plan's seats; employees do not. */
  programUsers?: number
}
/** Own attendance — day marks, requests, their documents, explanations — is
 * HR's, for the employees HR keeps. A field agent is outside it altogether
 * (owner, 2026-10-14 for the day; 2026-10-20: «у полевого агента всё кадровое
 * убрать совсем»), so AGENT is not a self role. */
const SELF_ROLES = new Set(["EMPLOYEE", "ADMIN", "MANAGER", "SUPERVISOR"])
export function mayUseAttendanceSelf(role: string, attendanceEnabled: boolean, participant: boolean, excluded = false) {
  return attendanceEnabled && !excluded && SELF_ROLES.has(role) && participant
}
/** Exact allowlist is applied by fresh mobile authentication, including dual
 * web/mobile transports that don't use withMobileRls. Unknown paths deny. */
export function officeAttendanceMobilePath(method: string, path: string) {
  if (method === "GET" && path === "/api/v2/mtm/mobile/route-field/attendance/marks") return true
  if (method === "GET" && path === "/api/v2/mtm/mobile/route-field/attendance/leave") return true
  if ((method === "GET" || method === "POST") && path === "/api/v2/mtm/mobile/route-field/attendance/explanations") return true
  if (method === "POST" && path === "/api/v2/mtm/mobile/route-field/workday-return") return true
  if ((method === "GET" || method === "POST") && ["/api/v2/mtm/mobile/route-field/attendance/location-consent", "/api/v2/mtm/mobile/route-field/attendance/installation"].includes(path)) return true
  if ((method === "POST" || method === "DELETE") && path === "/api/v2/mtm/mobile/route-field/device-tokens") return true
  // The employee's own computer as a workplace (owner, 2026-11-04). Listed in
  // `mobile-api-path.ts` only, the Time token got 401 on all three on prod.
  if (method === "POST" && path === "/api/v2/mtm/mobile/route-field/attendance/desk-pairing") return true
  if (method === "GET" && path === "/api/v2/mtm/mobile/route-field/attendance/desks") return true
  if (method === "POST" && /^\/api\/v2\/mtm\/mobile\/route-field\/attendance\/desks\/[a-f0-9-]{36}\/revoke$/.test(path)) return true
  // «Kabinetim» in the Time app (step 4, 2026-12-21): the kabinet's own stores, read with the Time token. Each one
  // asks `requireAttendanceSelf` again; «Rəhbərlər üçün» also asks the card's CRM login, so an employee gets 403.
  if (method === "GET" && ["panel", "documents", "my-data", "month", "colleagues", "team-leave", "team-today", "team-approvals", "announcements", "certificates", "pay", "pay/file"]
    .some(section => path === `/api/v2/mtm/mobile/route-field/attendance/${section}`)) return true
  // A signature document is a cuid; a uuid is admitted too, and the handler answers 404 for any id not the person's own.
  if (method === "POST" && /^\/api\/v2\/mtm\/mobile\/route-field\/attendance\/documents\/[a-z0-9][a-z0-9-]{19,39}\/(?:sign|copy)$/.test(path)) return true
  // «Arayışlar» (2026-12-24): ask HR for a certificate, take the request back, save the ready one.
  if (method === "POST" && path === "/api/v2/mtm/mobile/route-field/attendance/certificates") return true
  if (method === "DELETE" && /^\/api\/v2\/mtm\/mobile\/route-field\/attendance\/certificates\/[a-z0-9][a-z0-9-]{19,39}$/.test(path)) return true
  if (method === "GET" && /^\/api\/v2\/mtm\/mobile\/route-field\/attendance\/certificates\/[a-z0-9][a-z0-9-]{19,39}\/file$/.test(path)) return true
  // «Şəxsi iş anketi» (2026-12-29): the questions about the person's own file, one answer, sending them, and the photograph.
  if (["GET", "PUT", "POST"].includes(method) && path === "/api/v2/mtm/mobile/route-field/attendance/file-request") return true
  if ((method === "GET" || method === "POST") && path === "/api/v2/mtm/mobile/route-field/attendance/file-request/photo") return true
  // «Elanlar və ad günləri» (step 6): the person hides their birthday from colleagues, or shows it again.
  if (method === "POST" && path === "/api/v2/mtm/mobile/route-field/attendance/birthday") return true
  // A manager's decision on his person's request: the kabinet's `decideTeamRequest`, so the CRM's review rights decide.
  if (method === "POST" && /^\/api\/v2\/mtm\/mobile\/route-field\/attendance\/team-approvals\/[a-f0-9-]{36}$/.test(path)) return true
  // The app's language, chosen in Time's profile, for the employee's own notices.
  if (method === "PUT" && path === "/api/v1/mtm/mobile/language") return true
  if (method === "GET" && ["/api/v1/mtm/mobile/bootstrap", "/api/v1/mtm/mobile/ping", "/api/v1/mtm/mobile/profile",
    "/api/v1/mtm/mobile/notifications", "/api/v2/mtm/mobile/route-field/attendance/requests", "/api/v2/mtm/mobile/route-field/attendance/request-limits"].includes(path)) return true
  if (method === "POST" && ["/api/v1/mtm/mobile/sync/push", "/api/v2/mtm/mobile/route-field/attendance/requests", "/api/v2/mtm/mobile/route-field/attendance/attachments"].includes(path)) return true
  if (method === "PATCH" && path === "/api/v1/mtm/mobile/notifications") return true
  // A manager in a Personnel-only tenant reviews his people's requests from
  // the app (2026-10-17). The handlers themselves require TEAM_READ and the
  // browser's review rights, so an employee gets nothing from them.
  if (method === "GET" && path === "/api/v1/mtm/mobile/manager/approvals") return true
  if (method === "POST" && /^\/api\/v1\/mtm\/mobile\/manager\/attendance-requests\/[a-f0-9-]{36}\/decision$/.test(path)) return true
  if (method === "DELETE" && /^\/api\/v2\/mtm\/mobile\/route-field\/attendance\/requests\/[a-f0-9-]{36}$/.test(path)) return true
  return (method === "GET" || method === "DELETE") && /^\/api\/v2\/mtm\/mobile\/route-field\/attendance\/attachments\/[a-f0-9-]{36}$/.test(path)
}
