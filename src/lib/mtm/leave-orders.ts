import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { companySigner } from "@/lib/company-signer"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { attendanceEmployeeManager } from "@/lib/mtm/attendance-employee-store"
import { attendanceRuleForDate } from "@/lib/mtm/attendance-rules"
import { readAttendanceRules } from "@/lib/mtm/attendance-rule-store"
import { AttendanceRequestDetailsSchema } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import { leaveBalance, leaveChargedDates } from "@/lib/mtm/leave-year"
import { ANNUAL_LEAVE_KEY, leaveFail, leaveReturnDate, leaveTimezone, readLeaveFacts } from "@/lib/mtm/leave-store"
import { LeaveOrderInputSchema, LeaveOrderVoidSchema, type LeaveOrderDraft, type LeaveOrderFacts, type LeaveOrderRow, type LeaveOrders } from "@/lib/mtm/leave-contract"

/**
 * Leave orders («əmr», Labour Code art. 138): the paper HR used to type in Word, filled in from the
 * approved leave and the employee's card. HR and administrators only. What it says is frozen when it is
 * issued; a wrong one is voided with a reason and keeps its number.
 */
type Tx = Prisma.TransactionClient
/** How far back an approved leave without an order is still offered. */
const WAITING_BACK_DAYS = 60
const key = (value: Date) => value.toISOString().slice(0, 10)
const day = (value: string) => new Date(`${value}T00:00:00.000Z`)
const between = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

/** The number after the last one: «46-M» → «47-M», «ƏM/009» → «ƏM/010». */
export function nextLeaveOrderNumber(last: string | null): string {
  const digits = last?.match(/\d+/)
  if (!last || !digits) return "1-M"
  return last.replace(digits[0], String(Number(digits[0]) + 1).padStart(digits[0].length, "0"))
}

/** The company's side of a personnel paper: its name and director from «Bizim rekvizitlər». */
export async function companyFacts(tx: Tx, organizationId: string): Promise<Pick<LeaveOrderFacts, "company" | "director" | "directorTitle">> {
  const organization = await tx.organization.findUnique({ where: { id: organizationId }, select: { name: true, settings: true } })
  const invoice = ((organization?.settings as Record<string, unknown> | null)?.invoice ?? {}) as Record<string, unknown>
  const signer = companySigner(invoice)
  return { company: typeof invoice.companyName === "string" && invoice.companyName.trim() ? invoice.companyName.trim() : organization?.name ?? "", director: signer.name, directorTitle: signer.title }
}
const requestSelect = { id: true, agentId: true, startDate: true, endDate: true, attendanceDetails: true, agent: { select: { id: true, name: true, position: true, createdAt: true, department: { select: { name: true } }, team: { select: { name: true } } } } } satisfies Prisma.MtmHrmRequestSelect
type RequestRow = Prisma.MtmHrmRequestGetPayload<{ select: typeof requestSelect }>
/** Approved annual leave by whole days, of people this section keeps. */
const ORDERABLE = { status: "APPROVED", attendanceDetails: { path: ["dayKind", "key"], equals: ANNUAL_LEAVE_KEY }, agent: { is: { ...ATTENDANCE_TRACKED_CARD_WHERE } } } satisfies Prisma.MtmHrmRequestWhereInput
const wholeDays = (row: RequestRow) => { const details = AttendanceRequestDetailsSchema.safeParse(row.attendanceDetails); return details.success && details.data.unit === "DAYS" }

async function drafts(tx: Tx, organizationId: string, rows: readonly RequestRow[], timezone: string, today: string): Promise<LeaveOrderDraft[]> {
  if (!rows.length) return []
  const cards = [...new Map(rows.map(row => [row.agentId, row.agent])).values()]
  const book = await readLeaveFacts(tx, organizationId, cards, timezone), company = await companyFacts(tx, organizationId)
  const weekendDays = attendanceRuleForDate(await readAttendanceRules(organizationId, tx), today).weekendDays
  return rows.map(row => {
    const from = key(row.startDate), to = key(row.endDate), workYear = leaveBalance(book.facts.get(row.agentId)!, from, today).workYear
    // The order names the work year: without a hire date there is none, and the screen says so.
    return { leaveRequestId: row.id, agentId: row.agentId, from, to, days: leaveChargedDates(from, to, book.holidays).length, returnDate: leaveReturnDate(to, book.holidays, weekendDays),
      workYear: workYear ?? { from: "", to: "" }, noticeDays: between(today, from),
      facts: { ...company, employee: row.agent.name, position: row.agent.position, department: row.agent.department?.name ?? row.agent.team?.name ?? null } }
  })
}

type OrderRow = { id: string; leaveRequestId: string; agentId: string; number: string; year: number; issuedOn: Date; startDate: Date; endDate: Date; returnDate: Date
  days: Prisma.Decimal; workYearStart: Date; workYearEnd: Date; snapshot: unknown; voidedAt: Date | null; voidReason: string | null; leaveStatus: string }
const toOrder = (row: OrderRow): LeaveOrderRow => ({ id: row.id, leaveRequestId: row.leaveRequestId, agentId: row.agentId, number: row.number, year: row.year, issuedOn: key(row.issuedOn),
  from: key(row.startDate), to: key(row.endDate), returnDate: key(row.returnDate), days: Number(row.days), workYear: { from: key(row.workYearStart), to: key(row.workYearEnd) },
  facts: row.snapshot as LeaveOrderFacts, voidedAt: row.voidedAt?.toISOString() ?? null, voidReason: row.voidReason, leaveCancelled: row.leaveStatus === "CANCELLED" })
const ORDER_COLUMNS = Prisma.sql`o.id, o."leaveRequestId", o."agentId", o.number, o.year, o."issuedOn", o."startDate", o."endDate", o."returnDate", o.days, o."workYearStart", o."workYearEnd", o.snapshot, o."voidedAt", o."voidReason", r.status::text AS "leaveStatus"`
const ORDER_FROM = Prisma.sql`mtm_leave_orders o JOIN mtm_hrm_requests r ON r."organizationId" = o."organizationId" AND r.id = o."leaveRequestId"`
async function lastNumber(tx: Tx, organizationId: string, year: number): Promise<string | null> {
  const [row] = await tx.$queryRaw<Array<{ number: string }>>`SELECT number FROM mtm_leave_orders WHERE "organizationId" = ${organizationId} AND year = ${year} ORDER BY "createdAt" DESC, id DESC LIMIT 1`
  return row?.number ?? null
}

export async function readLeaveOrders(actor: AttendanceReviewer, now = new Date()): Promise<LeaveOrders> {
  const { organizationId } = actor
  return prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    const timezone = await leaveTimezone(tx, organizationId), today = currentDateKey(now, timezone)
    const orders = await tx.$queryRaw<OrderRow[]>`SELECT ${ORDER_COLUMNS} FROM ${ORDER_FROM} WHERE o."organizationId" = ${organizationId} ORDER BY o."issuedOn" DESC, o."createdAt" DESC LIMIT 500`
    const live = await tx.$queryRaw<Array<{ leaveRequestId: string }>>`SELECT "leaveRequestId" FROM mtm_leave_orders WHERE "organizationId" = ${organizationId} AND "voidedAt" IS NULL`
    const waiting = (await tx.mtmHrmRequest.findMany({ where: { organizationId, ...ORDERABLE, startDate: { gte: new Date(day(today).getTime() - WAITING_BACK_DAYS * 86_400_000) }, id: { notIn: live.map(row => row.leaveRequestId) } },
      select: requestSelect, orderBy: [{ startDate: "asc" }, { id: "asc" }], take: 200 })).filter(wholeDays)
    return { today, nextNumber: nextLeaveOrderNumber(await lastNumber(tx, organizationId, Number(today.slice(0, 4)))), waiting: await drafts(tx, organizationId, waiting, timezone, today), orders: orders.map(toOrder) }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 })
}

/** One live order per leave, one use per number in a year: the database keeps both, two clicks at once included. */
export async function issueLeaveOrder(actor: AttendanceReviewer, raw: unknown, now = new Date()): Promise<{ order: LeaveOrderRow; idempotent: boolean }> {
  const parsed = LeaveOrderInputSchema.safeParse(raw)
  if (!parsed.success) return leaveFail("INVALID", 400)
  const input = parsed.data, { organizationId } = actor, year = Number(input.issuedOn.slice(0, 4))
  return prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-leave-orders:${organizationId}`}, 0))`
    const timezone = await leaveTimezone(tx, organizationId), today = currentDateKey(now, timezone)
    if (Math.abs(between(today, input.issuedOn)) > 366) return leaveFail("INVALID", 400)
    const read = async (where: Prisma.Sql) => (await tx.$queryRaw<OrderRow[]>`SELECT ${ORDER_COLUMNS} FROM ${ORDER_FROM} WHERE o."organizationId" = ${organizationId} AND ${where}`).map(toOrder)[0]
    const existing = await read(Prisma.sql`o."leaveRequestId" = ${input.leaveRequestId} AND o."voidedAt" IS NULL`)
    if (existing) return existing.number === input.number ? { order: existing, idempotent: true } : leaveFail("ORDER_EXISTS")
    // The leave cannot be withdrawn between reading it and writing its order.
    await tx.$queryRaw`SELECT id FROM mtm_hrm_requests WHERE "organizationId" = ${organizationId} AND id = ${input.leaveRequestId} FOR SHARE`
    const row = await tx.mtmHrmRequest.findFirst({ where: { organizationId, id: input.leaveRequestId, ...ORDERABLE }, select: requestSelect })
    if (!row || !wholeDays(row)) return leaveFail("ORDER_LEAVE_UNAVAILABLE")
    const [draft] = await drafts(tx, organizationId, [row], timezone, today)
    if (!draft.workYear.from) return leaveFail("HIRE_DATE_REQUIRED")
    if (await read(Prisma.sql`o.year = ${year} AND o.number = ${input.number}`)) return leaveFail("ORDER_NUMBER_TAKEN")
    const id = randomUUID()
    await tx.$executeRaw`INSERT INTO mtm_leave_orders (id, "organizationId", "agentId", "leaveRequestId", year, number, "issuedOn", "startDate", "endDate", "returnDate", days, "workYearStart", "workYearEnd", snapshot, "createdBy")
      VALUES (${id}, ${organizationId}, ${row.agentId}, ${row.id}, ${year}, ${input.number}, ${input.issuedOn}::date, ${draft.from}::date, ${draft.to}::date, ${draft.returnDate}::date, ${draft.days}::numeric,
        ${draft.workYear.from}::date, ${draft.workYear.to}::date, ${JSON.stringify(draft.facts)}::jsonb, ${actor.userId})`
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId: row.agentId, action: "MTM_LEAVE_ORDER_ISSUED", entity: "mtm_leave_order", entityId: id, metadataKind: "mtm_leave",
      newData: { number: input.number, issuedOn: input.issuedOn, leaveRequestId: row.id, from: draft.from, to: draft.to, days: draft.days } } })
    return { order: (await read(Prisma.sql`o.id = ${id}`))!, idempotent: false }
  }, { timeout: 15_000 })
}

export async function voidLeaveOrder(actor: AttendanceReviewer, id: string, raw: unknown, now = new Date()) {
  const parsed = LeaveOrderVoidSchema.safeParse(raw)
  if (!parsed.success) return leaveFail("INVALID", 400)
  const { organizationId } = actor
  return prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    const changed = await tx.$queryRaw<Array<{ agentId: string; number: string }>>`UPDATE mtm_leave_orders SET "voidedAt" = ${now}, "voidedBy" = ${actor.userId}, "voidReason" = ${parsed.data.reason}
      WHERE "organizationId" = ${organizationId} AND id = ${id} AND "voidedAt" IS NULL RETURNING "agentId", number`
    if (!changed.length) return leaveFail("ORDER_UNAVAILABLE", 404)
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, agentId: changed[0].agentId, action: "MTM_LEAVE_ORDER_VOIDED", entity: "mtm_leave_order", entityId: id, metadataKind: "mtm_leave",
      newData: { number: changed[0].number, reason: parsed.data.reason } } })
    return { id }
  })
}

/** An issued order, or the draft of one — the same paper, with «layihə» on it and no number yet. */
export async function readLeaveOrderPaper(actor: AttendanceReviewer, id: string, now = new Date()): Promise<LeaveOrderRow | (LeaveOrderDraft & { number: null; issuedOn: string })> {
  const { organizationId } = actor
  return prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    const [order] = await tx.$queryRaw<OrderRow[]>`SELECT ${ORDER_COLUMNS} FROM ${ORDER_FROM} WHERE o."organizationId" = ${organizationId} AND o.id = ${id}`
    if (order) return toOrder(order)
    const timezone = await leaveTimezone(tx, organizationId), today = currentDateKey(now, timezone)
    const row = await tx.mtmHrmRequest.findFirst({ where: { organizationId, id, ...ORDERABLE }, select: requestSelect })
    if (!row || !wholeDays(row)) return leaveFail("ORDER_UNAVAILABLE", 404)
    const [draft] = await drafts(tx, organizationId, [row], timezone, today)
    return { ...draft, number: null, issuedOn: today }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 })
}
