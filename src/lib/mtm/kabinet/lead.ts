/**
 * «Kabinetim», step 3b — «Rəhbərlər üçün»: a manager's two tiles, the requests waiting for them and their people
 * today. Nothing here decides who is a manager or whose request they may decide: the kabinet asks exactly what
 * the Time app's manager approvals ask (src/app/api/v1/mtm/mobile/manager/approvals) and what HR's «Bu gün» page
 * reads — the card names its CRM login (`mobileAttendanceReviewer`), and that login's own review and read rights
 * (`resolveAttendanceReviewerScope`, `currentAttendanceReadActor`) set the scope. A manager the CRM and Time do not
 * let decide sees no such block in the kabinet either; one's own request never reaches one's own queue.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { requireAttendanceSelf, type AttendanceSelf } from "@/lib/mtm/attendance-self-access"
import { mobileAttendanceReviewer } from "@/lib/mtm/mobile-attendance-reviewer"
import { listAttendanceRequestsForReview, type AttendanceReviewItem } from "@/lib/mtm/attendance-request-review"
import { decideAttendanceRequest, type AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { currentAttendanceReadActor } from "@/lib/mtm/attendance-read-access"
import { AttendanceReportAccessError, readMtmAttendanceReportInTransaction } from "@/lib/mtm/attendance-report-store"
import { attendanceBoard, summarizeAttendanceToday, type AttendanceBoardStatus } from "@/lib/mtm/attendance-today"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"

type Tx = Prisma.TransactionClient
type Names = { az: string; ru: string; en: string }

/** Card roles that have people under them; an employee's card has no «Rəhbərlər üçün». */
const LEAD_ROLES = new Set(["ADMIN", "MANAGER", "SUPERVISOR"])

const notALead = () => new AttendanceRequestError("KABINET_NOT_A_LEAD", 403)
/** The review and read refusals of the stores below: for the kabinet, all mean the same — not a manager here. */
const REFUSED = new Set(["MTM_ATTENDANCE_DECISION_FORBIDDEN", "MTM_ATTENDANCE_RISK_FORBIDDEN"])

async function reviewerOf(self: AttendanceSelf): Promise<AttendanceReviewer> {
  if (!LEAD_ROLES.has(self.role)) throw notALead()
  const reviewer = await mobileAttendanceReviewer({ orgId: self.organizationId, agentId: self.agentId })
  if (!reviewer) throw notALead()
  return reviewer
}

function asLeadRefusal(error: unknown): never {
  if (error instanceof AttendanceReportAccessError) throw notALead()
  if (error instanceof AttendanceRequestError && REFUSED.has(error.code)) throw notALead()
  throw error
}

// ── «Təsdiq gözləyənlər» ───────────────────────────────────────────────────────────────────────────────────

export interface KabinetApproval {
  id: string
  /** The request as read: a decision on a request changed since is refused (MTM_ATTENDANCE_REQUEST_CHANGED). */
  version: string
  employeeName: string
  teamName: string | null
  kind: string
  unit: "DAYS" | "HOURS"
  names: Names | null
  startDate: string
  endDate: string
  startTime: string | null
  endTime: string | null
  reason: string
  submittedAt: string
  /** With two-step approval, this manager's «yes» passes the request on to HR. */
  passesToHr: boolean
  attachments: number
}

function approvalOf(item: AttendanceReviewItem): KabinetApproval {
  return {
    id: item.id, version: item.version, employeeName: item.employeeName, teamName: item.teamName,
    kind: item.details.kind, unit: item.details.unit, names: item.details.kind === "TIME_CORRECTION" ? null : item.details.dayKind?.names ?? null,
    startDate: item.startDate, endDate: item.endDate, startTime: item.details.startTime ?? null, endTime: item.details.endTime ?? null,
    reason: item.reason, submittedAt: item.submittedAt, passesToHr: item.approval.passesToHr, attachments: item.details.attachmentIds.length,
  }
}

export async function readTeamApprovals(self: AttendanceSelf): Promise<{ items: KabinetApproval[]; more: boolean }> {
  const reviewer = await reviewerOf(self)
  const page = await listAttendanceRequestsForReview(reviewer, { status: "PENDING" }).catch(asLeadRefusal)
  return { items: page.items.filter((item: AttendanceReviewItem) => item.canDecide).map(approvalOf), more: page.nextCursor !== null }
}

/** The manager's decision, by the Time app's own path: the same rights, the same note rule, the same push to the employee. */
export async function decideTeamRequest(self: AttendanceSelf, requestId: string, raw: unknown) {
  const reviewer = await reviewerOf(self)
  // Not remapped: «not yours to decide» (another line, one's own) is said as such, not as «not a manager».
  const result = await decideAttendanceRequest(reviewer, requestId, raw)
  return { status: result.request.status, passedToHr: result.passedToHr }
}

// ── «Komandam bu gün» ──────────────────────────────────────────────────────────────────────────────────────

export interface KabinetTeamPerson {
  id: string
  name: string
  position: string | null
  department: string | null
  team: string | null
  status: AttendanceBoardStatus
  /** When the status began: came, went on a break, left. */
  since: string | null
  late: boolean
  lateSeconds: number
  /** Why they are away today, by the company's name of the day. */
  away: Names | null
}

export interface KabinetTeamToday {
  today: string
  timezone: string
  expected: number
  arrived: number
  late: number
  absent: number
  away: number
  notYet: number
  people: KabinetTeamPerson[]
}

async function readTeamTodayIn(tx: Tx, self: AttendanceSelf, reviewer: AttendanceReviewer, now: Date): Promise<KabinetTeamToday> {
  const timezone = await requireAttendanceSelf(tx, self)
  const actor = await currentAttendanceReadActor(tx, reviewer)
  const today = currentDateKey(now, timezone)
  const report = await readMtmAttendanceReportInTransaction(tx, { organizationId: self.organizationId, actor, query: { from: today, to: today, form: "ALL" }, now })
  // The manager's own day is in «Giriş-çıxış»; «my team» is the people under them.
  const rows = report.rows.filter(row => row.employeeId !== self.agentId)
  const summary = summarizeAttendanceToday(rows, today), board = attendanceBoard(rows, today)
  return {
    today, timezone, expected: summary.expected, arrived: summary.arrived, late: summary.late, absent: summary.absent, away: summary.away,
    notYet: board.counts.notYet,
    people: board.people.map(person => ({
      id: person.employeeId, name: person.name, position: person.position, department: person.departmentName, team: person.teamName,
      status: person.status, since: person.since, late: person.late, lateSeconds: person.row.lateSeconds ?? 0,
      away: person.status === "away" ? person.row.dayKind?.names ?? null : null,
    })),
  }
}

export async function readTeamToday(self: AttendanceSelf, now = new Date()): Promise<KabinetTeamToday> {
  const reviewer = await reviewerOf(self)
  return prisma.$transaction((tx: Tx) => readTeamTodayIn(tx, self, reviewer, now), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 })
    .catch(asLeadRefusal)
}

/**
 * The panel's figures for «Rəhbərlər üçün», or null for a person who is not a manager here. Each half is shown
 * only if the CRM would show it: a manager who may read the team but not decide gets the team tile alone.
 */
export async function readLeadFigures(self: AttendanceSelf, now = new Date()): Promise<{ pending: number | null; arrived: number | null; expected: number | null } | null> {
  if (!LEAD_ROLES.has(self.role)) return null
  const quietly = <T,>(read: () => Promise<T>) => read().then(value => value, (error: unknown) => {
    if (error instanceof AttendanceRequestError || error instanceof AttendanceReportAccessError) return null
    throw error
  })
  const approvals = await quietly(() => readTeamApprovals(self))
  const team = await quietly(() => readTeamToday(self, now))
  if (!approvals && !team) return null
  return { pending: approvals ? approvals.items.length : null, arrived: team?.arrived ?? null, expected: team?.expected ?? null }
}
