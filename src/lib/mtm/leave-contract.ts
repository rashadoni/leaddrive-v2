import { z } from "zod"
import { isDateKey } from "@/lib/mtm/mobile-week"
import type { AttendanceReviewItem } from "@/lib/mtm/attendance-request-review"
import type { LeaveBalance } from "@/lib/mtm/leave-year"

/** Personnel → Leave: what its screens and routes exchange. A plain module — the browser imports it. */
const date = z.string().refine(isDateKey)
const days = z.number().min(0).max(366).multipleOf(0.5)
const id = z.string().min(1).max(191)
const reason = z.string().trim().min(3).max(1000)

export const LeaveOverviewQuerySchema = z.object({ from: date, to: date }).strict()
  .refine(value => value.to >= value.from && Date.parse(value.to) - Date.parse(value.from) <= 370 * 86_400_000)

/** One save for a person: the hire date while the card has none, the norm, and the opening balance. */
export const LeaveEntitlementInputSchema = z.object({
  requestId: z.string().uuid(), agentId: id, expectedVersion: z.number().int().min(0),
  hireDate: date.optional(), baseDays: days.nullable(), extraDays: days,
  /** Omitted: the opening already on record stays. */
  opening: z.object({ usedDays: days, carryDays: z.number().min(-366).max(3660).multipleOf(0.5) }).strict().optional(),
  reason,
}).strict()
export type LeaveEntitlementInput = z.infer<typeof LeaveEntitlementInputSchema>
export const LeaveNormInputSchema = z.object({ days, version: z.string().datetime().nullable() }).strict()

export const LeaveOrderInputSchema = z.object({ leaveRequestId: id, number: z.string().trim().min(1).max(32), issuedOn: date }).strict()
export const LeaveOrderVoidSchema = z.object({ reason }).strict()
/** An order is written at least this many days before the leave begins. */
export const LEAVE_ORDER_NOTICE_DAYS = 5

export const LEAVE_SPAN_TONES = ["leave", "sick", "trip", "other"] as const
export type LeaveSpanTone = (typeof LEAVE_SPAN_TONES)[number]
export type LeaveKindNames = { az: string; ru: string; en: string }
export type LeaveSpan = { id: string; agentId: string; annual: boolean; tone: LeaveSpanTone; names: LeaveKindNames; from: string; to: string
  status: "PENDING" | "APPROVED"; days: number }
export type LeavePerson = { id: string; name: string; position: string | null; departmentId: string | null; departmentName: string | null
  entitlementVersion: number; ownBaseDays: number | null; ownExtraDays: number; editable: boolean; balance: LeaveBalance }
/** A request waiting for a decision, with what the person deciding has to know. */
export type LeaveQueueItem = AttendanceReviewItem & {
  position: string | null; departmentName: string | null; departmentSize: number; annual: boolean; tone: LeaveSpanTone; days: number
  /** Null for a kind that takes nothing from the balance, or while the balance is unknown. */
  balance: { before: number; after: number } | null
  balanceState: LeaveBalance["state"]
  /** The first day this person may take leave, when the request begins earlier. */
  tooEarlyUntil: string | null
  absent: Array<{ name: string; from: string; to: string; pending: boolean }>
  holidays: string[]
}
export type LeaveOverview = {
  today: string; from: string; to: string; canManage: boolean; canDecide: boolean
  norm: { days: number; version: string | null }
  people: LeavePerson[]; spans: LeaveSpan[]; queue: LeaveQueueItem[]; queueHasMore: boolean
  holidays: string[]; weekendDays: number[]
  /** Years the screen shows for which the company's calendar holds no holiday yet: the day counts may change. */
  yearsWithoutHolidays: number[]
}
export type LeaveOrderFacts = { company: string; employee: string; position: string | null; department: string | null
  director: string | null; directorTitle: string | null }
export type LeaveOrderRow = { id: string; leaveRequestId: string; agentId: string; number: string; year: number; issuedOn: string; from: string; to: string
  returnDate: string; days: number; workYear: { from: string; to: string }; facts: LeaveOrderFacts; voidedAt: string | null; voidReason: string | null
  /** The leave itself was withdrawn after the order was issued. */
  leaveCancelled: boolean }
export type LeaveOrderDraft = Omit<LeaveOrderRow, "id" | "number" | "year" | "issuedOn" | "voidedAt" | "voidReason" | "leaveCancelled"> & { noticeDays: number }
export type LeaveOrders = { today: string; nextNumber: string; waiting: LeaveOrderDraft[]; orders: LeaveOrderRow[] }
export type LeaveEmployee = { today: string; person: LeavePerson; norm: number; history: Array<LeaveSpan & { closed: "REJECTED" | "CANCELLED" | null; orderId: string | null; orderNumber: string | null }> }
/** What an employee sees of their own leave in the phone app. */
export type OwnLeave = { today: string; balance: LeaveBalance; preview: { days: number; holidays: string[]; before: number | null; after: number | null } | null }
