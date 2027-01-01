/** Budgets of purchasing in the database: read with their figures, changed under the lock of the row, every change with a line of the journal. */
import { baseRoleOf } from "@/lib/role-ids"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { isAdmin, type Role } from "@/lib/permissions"
import { dayOf } from "@/lib/procurement/company"
import { procurementNumber } from "@/lib/procurement/numbering"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { budgetFigures, budgetFor, foldCategory, nextPeriod, overlaps, type BudgetFigures } from "./rules"

type Tx = Prisma.TransactionClient
type Db = Tx | typeof prisma

export class BudgetError extends Error {
  constructor(readonly code: "NOT_FOUND" | "DEPARTMENT_NOT_FOUND" | "OVERLAP" | "REASON_NEEDED" | "CLOSED" | "NOTHING_LEFT" | "PERIOD" | "NAME_TAKEN" | "ORDERS_WAIT", readonly details: Record<string, unknown> = {}) { super(code) }
}
export const BUDGET_STATUS: Record<BudgetError["code"], number> = { NOT_FOUND: 404, DEPARTMENT_NOT_FOUND: 404, OVERLAP: 409, REASON_NEEDED: 400, CLOSED: 409, NOTHING_LEFT: 409, PERIOD: 400, NAME_TAKEN: 409, ORDERS_WAIT: 409 }

/** Money is given by whoever answers for it, not by whoever spends it. */
export const maySetBudgets = (role: string): boolean => isAdmin(role as Role) || role === "manager" || baseRoleOf(role) === "finance"

export interface Department { id: string; name: string }
export interface BudgetRow extends BudgetFigures { id: string; department: Department; category: string; start: string; end: string; currency: string; warnPct: number; onOver: "ask" | "warn"; status: "open" | "closed" }
const day = (date: Date) => date.toISOString().slice(0, 10)
const asDate = (value: string) => new Date(`${value}T00:00:00Z`)
type Stored = { id: string; departmentId: string; category: string; periodStart: Date; periodEnd: Date; amount: Prisma.Decimal; currency: string; warnPct: number; onOver: string; status: string }

export async function companyToday(orgId: string, now = new Date()): Promise<string> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  return dayOf(now, organizationTimezone(org?.settings) ?? "Asia/Baku")
}

export const listDepartments = (orgId: string): Promise<Department[]> => prisma.procurementDepartment.findMany({ where: { organizationId: orgId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } })
export async function addDepartment(orgId: string, userId: string | null, name: string): Promise<Department> {
  const clean = name.trim().replace(/\s+/g, " ")
  const same = (await listDepartments(orgId)).find((one) => foldCategory(one.name) === foldCategory(clean))
  if (same) return same
  const made = await prisma.procurementDepartment.create({ data: { organizationId: orgId, name: clean, createdById: userId }, select: { id: true, name: true } })
  logAudit(orgId, "create", "procurement_department", made.id, made.name, { userId: userId ?? undefined })
  return made
}
/** What has been bought for before: offered while a new category is typed. */
export async function listCategories(orgId: string): Promise<string[]> {
  const [requests, budgets] = await Promise.all([
    prisma.purchaseRequest.findMany({ where: { organizationId: orgId, category: { not: null } }, distinct: ["category"], select: { category: true }, take: 100 }) as Promise<{ category: string | null }[]>,
    prisma.procurementBudget.findMany({ where: { organizationId: orgId, category: { not: "" } }, distinct: ["category"], select: { category: true }, take: 100 }) as Promise<{ category: string }[]>,
  ])
  const seen = new Map([...budgets, ...requests].flatMap((row) => (row.category ? [[foldCategory(row.category), row.category] as const] : [])))
  return [...seen.values()].sort((a, b) => a.localeCompare(b, "az"))
}

async function withFigures(db: Db, orgId: string, budgets: readonly Stored[], today: string): Promise<BudgetRow[]> {
  if (!budgets.length) return []
  const ids = budgets.map((one) => one.id)
  const [orders, departments] = await Promise.all([
    db.purchaseOrder.findMany({ where: { organizationId: orgId, budgetId: { in: ids } }, select: { budgetId: true, status: true, budgetAmount: true, totalAmount: true, items: { select: { unitPrice: true, receivedQuantity: true } } } }) as Promise<{ budgetId: string; status: string; budgetAmount: Prisma.Decimal | null; totalAmount: Prisma.Decimal; items: { unitPrice: Prisma.Decimal; receivedQuantity: Prisma.Decimal }[] }[]>,
    db.procurementDepartment.findMany({ where: { organizationId: orgId, id: { in: [...new Set(budgets.map((one) => one.departmentId))] } }, select: { id: true, name: true } }) as Promise<Department[]>,
  ])
  return budgets.map((one) => {
    const terms = { amount: Number(one.amount), warnPct: one.warnPct, onOver: one.onOver as "ask" | "warn", status: one.status as "open" | "closed", start: day(one.periodStart), end: day(one.periodEnd) }
    const own = orders.filter((order) => order.budgetId === one.id).map((order) => {
      const total = Number(order.totalAmount), came = order.items.reduce((sum, item) => sum + Number(item.unitPrice) * Number(item.receivedQuantity), 0)
      return { status: order.status, sum: order.budgetAmount === null ? null : Number(order.budgetAmount), arrived: total > 0 ? came / total : 0 }
    })
    return { ...budgetFigures(terms, own, today), id: one.id, department: departments.find((dep) => dep.id === one.departmentId) ?? { id: one.departmentId, name: "—" }, category: one.category, start: terms.start, end: terms.end, currency: one.currency, warnPct: one.warnPct, onOver: terms.onOver, status: terms.status }
  })
}

export async function listBudgets(orgId: string, options: { all?: boolean; now?: Date } = {}): Promise<{ budgets: BudgetRow[]; today: string; currency: string }> {
  const today = await companyToday(orgId, options.now)
  const rows: Stored[] = await prisma.procurementBudget.findMany({ where: { organizationId: orgId, ...(options.all ? {} : { status: "open" }) }, orderBy: [{ periodStart: "desc" }, { createdAt: "asc" }], take: 500 })
  return { budgets: await withFigures(prisma, orgId, rows, today), today, currency: await resolveOrgDefaultCurrency(orgId) }
}

export interface BudgetCard extends BudgetRow {
  orders: { id: string; number: string; supplier: string; status: string; sum: number | null; at: string }[]
  events: { id: string; kind: string; by: string | null; was: number | null; amount: number | null; reason: string | null; order: { id: string; number: string } | null; at: string }[]
}
export async function readBudget(orgId: string, id: string): Promise<BudgetCard | null> {
  const row: Stored | null = await prisma.procurementBudget.findFirst({ where: { id, organizationId: orgId } })
  if (!row) return null
  const [[figures], orders, events] = await Promise.all([
    withFigures(prisma, orgId, [row], await companyToday(orgId)),
    prisma.purchaseOrder.findMany({ where: { organizationId: orgId, budgetId: id }, orderBy: { seq: "desc" }, take: 100, select: { id: true, seq: true, status: true, budgetAmount: true, submittedAt: true, createdAt: true, supplier: { select: { name: true } } } }),
    prisma.procurementBudgetEvent.findMany({ where: { organizationId: orgId, budgetId: id }, orderBy: { createdAt: "desc" }, take: 100 }),
  ])
  type Event = { id: string; kind: string; actorId: string | null; was: Prisma.Decimal | null; amount: Prisma.Decimal | null; reason: string | null; orderId: string | null; createdAt: Date }
  const people: { id: string; name: string | null; email: string }[] = await prisma.user.findMany({ where: { organizationId: orgId, id: { in: [...new Set((events as Event[]).flatMap((one) => one.actorId ?? []))] } }, select: { id: true, name: true, email: true } })
  const named = new Map(people.map((one) => [one.id, one.name || one.email])), numbers = new Map<string, string>(orders.map((one: { id: string; seq: number }) => [one.id, procurementNumber("order", one.seq)]))
  const number = (value: Prisma.Decimal | null) => (value === null ? null : Number(value))
  return {
    ...figures,
    orders: orders.map((one: { id: string; seq: number; status: string; budgetAmount: Prisma.Decimal | null; submittedAt: Date | null; createdAt: Date; supplier: { name: string } }) => ({ id: one.id, number: procurementNumber("order", one.seq), supplier: one.supplier.name, status: one.status, sum: number(one.budgetAmount), at: (one.submittedAt ?? one.createdAt).toISOString() })),
    events: (events as Event[]).map((one) => ({ id: one.id, kind: one.kind, by: one.actorId ? named.get(one.actorId) ?? null : null, was: number(one.was), amount: number(one.amount), reason: one.reason, order: one.orderId ? { id: one.orderId, number: numbers.get(one.orderId) ?? "" } : null, at: one.createdAt.toISOString() })),
  }
}

export interface NewBudget { departmentId: string; category: string; start: string; end: string; amount: number; warnPct?: number; onOver?: "ask" | "warn" }
/** Two budgets for the same purchases in the same days would each count them: refused. */
async function refuseOverlap(tx: Tx, orgId: string, one: NewBudget): Promise<void> {
  const beside: Stored[] = await tx.procurementBudget.findMany({ where: { organizationId: orgId, departmentId: one.departmentId, status: "open" } })
  const taken = beside.find((other) => foldCategory(other.category) === foldCategory(one.category) && overlaps({ start: one.start, end: one.end }, { start: day(other.periodStart), end: day(other.periodEnd) }))
  if (taken) throw new BudgetError("OVERLAP", { budgetId: taken.id, start: day(taken.periodStart), end: day(taken.periodEnd) })
}
const lockDepartment = async (tx: Tx, orgId: string, id: string) => {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "procurement_departments" WHERE "id" = ${id} AND "organizationId" = ${orgId} AND "isActive" FOR UPDATE`
  if (!rows.length) throw new BudgetError("DEPARTMENT_NOT_FOUND")
}
async function insertBudget(tx: Tx, orgId: string, userId: string | null, currency: string, one: NewBudget, kind: "created" | "carried_in", reason: string | null = null): Promise<string> {
  await lockDepartment(tx, orgId, one.departmentId)
  if (one.end < one.start) throw new BudgetError("PERIOD")
  await refuseOverlap(tx, orgId, one)
  const amount = new Prisma.Decimal(one.amount.toFixed(2))
  const made = await tx.procurementBudget.create({ data: { organizationId: orgId, departmentId: one.departmentId, category: one.category.trim().replace(/\s+/g, " "), periodStart: asDate(one.start), periodEnd: asDate(one.end), amount, currency, warnPct: one.warnPct ?? 80, onOver: one.onOver ?? "ask", createdById: userId }, select: { id: true } })
  await tx.procurementBudgetEvent.create({ data: { organizationId: orgId, budgetId: made.id, kind, actorId: userId, amount, reason } })
  return made.id
}
export async function createBudgets(orgId: string, userId: string | null, rows: readonly NewBudget[]): Promise<string[]> {
  const currency = await resolveOrgDefaultCurrency(orgId)
  const ids = await prisma.$transaction(async (tx: Tx) => { const made: string[] = []; for (const row of rows) made.push(await insertBudget(tx, orgId, userId, currency, row, "created")); return made }, { timeout: 30_000 })
  logAudit(orgId, "create", "procurement_budget", ids[0] ?? "—", `${ids.length}`, { newValue: rows.length === 1 ? rows[0] : { rows: rows.length }, userId: userId ?? undefined })
  return ids
}

async function held(tx: Tx, orgId: string, id: string): Promise<Stored> {
  await tx.$queryRaw`SELECT "id" FROM "procurement_budgets" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
  const row = await tx.procurementBudget.findFirst({ where: { id, organizationId: orgId } })
  if (!row) throw new BudgetError("NOT_FOUND")
  return row
}
export type BudgetChange = { act: "amount"; amount: number; reason: string } | { act: "rule"; warnPct: number; onOver: "ask" | "warn" } | { act: "carry" } | { act: "close" } | { act: "reopen" }
/** Returns the budget to look at after it: the next one once the rest was carried there. */
export async function changeBudget(orgId: string, userId: string | null, id: string, change: BudgetChange): Promise<string> {
  const today = await companyToday(orgId)
  const result = await prisma.$transaction(async (tx: Tx) => {
    const row = await held(tx, orgId, id)
    if (row.status === "closed" && change.act !== "reopen") throw new BudgetError("CLOSED")
    const say = (kind: string, more: Record<string, unknown> = {}) => tx.procurementBudgetEvent.create({ data: { organizationId: orgId, budgetId: id, kind, actorId: userId, ...more } })
    if (change.act === "amount") {
      if (!change.reason.trim()) throw new BudgetError("REASON_NEEDED")
      const amount = new Prisma.Decimal(change.amount.toFixed(2))
      await tx.procurementBudget.update({ where: { id }, data: { amount } })
      await say("amount", { was: row.amount, amount, reason: change.reason.trim() })
      return id
    }
    if (change.act === "rule") { await tx.procurementBudget.update({ where: { id }, data: { warnPct: change.warnPct, onOver: change.onOver } }); return id }
    if (change.act === "reopen") {
      if (row.status !== "closed") return id
      await refuseOverlap(tx, orgId, { departmentId: row.departmentId, category: row.category, start: day(row.periodStart), end: day(row.periodEnd), amount: 0 })
      await tx.procurementBudget.update({ where: { id }, data: { status: "open" } })
      await say("reopened")
      return id
    }
    const [figures] = await withFigures(tx, orgId, [row], today)
    // What waits for approval may still be refused: the rest of the period is not known yet.
    if (figures.asked > 0) throw new BudgetError("ORDERS_WAIT")
    await tx.procurementBudget.update({ where: { id }, data: { status: "closed" } })
    if (change.act === "close") { await say("closed", { amount: new Prisma.Decimal(figures.free) }); return id }
    if (figures.free <= 0) throw new BudgetError("NOTHING_LEFT")
    const next = nextPeriod(day(row.periodStart), day(row.periodEnd)), rest = new Prisma.Decimal(figures.free)
    const beside: Stored[] = await tx.procurementBudget.findMany({ where: { organizationId: orgId, departmentId: row.departmentId, status: "open", periodStart: asDate(next.start) } })
    const there = beside.find((other) => foldCategory(other.category) === foldCategory(row.category))
    // The money moves: it leaves this budget and stands in the next one.
    await tx.procurementBudget.update({ where: { id }, data: { amount: row.amount.minus(rest) } })
    await say("carried_out", { was: row.amount, amount: row.amount.minus(rest) })
    if (!there) return insertBudget(tx, orgId, userId, row.currency, { departmentId: row.departmentId, category: row.category, start: next.start, end: next.end, amount: figures.free, warnPct: row.warnPct, onOver: row.onOver as "ask" | "warn" }, "carried_in")
    await held(tx, orgId, there.id)
    await tx.procurementBudget.update({ where: { id: there.id }, data: { amount: { increment: rest } } })
    await tx.procurementBudgetEvent.create({ data: { organizationId: orgId, budgetId: there.id, kind: "carried_in", actorId: userId, was: there.amount, amount: there.amount.plus(rest) } })
    return there.id
  })
  logAudit(orgId, "update", "procurement_budget", id, change.act, { newValue: change, userId: userId ?? undefined })
  return result
}

// ─── An order against its budget ─────────────────────────────────────────────

export interface BudgetHint { id: string; name: string; category: string; free: number; amount: number; currency: string; state: BudgetFigures["state"]; usedPct: number; onOver: "ask" | "warn" }
export async function budgetHint(orgId: string, asked: { departmentId: string | null; category: string | null }, db: Db = prisma, today?: string): Promise<BudgetHint | null> {
  if (!asked.departmentId) return null
  const on = today ?? await companyToday(orgId)
  const rows: Stored[] = await db.procurementBudget.findMany({ where: { organizationId: orgId, departmentId: asked.departmentId, status: "open", periodStart: { lte: asDate(on) }, periodEnd: { gte: asDate(on) } } })
  const own = budgetFor(rows.map((row) => ({ ...row, start: day(row.periodStart), end: day(row.periodEnd) })), { ...asked, day: on })
  if (!own) return null
  const [one] = await withFigures(db, orgId, [own], on)
  return { id: one.id, name: one.department.name, category: one.category, free: one.free, amount: one.amount, currency: one.currency, state: one.state, usedPct: one.usedPct, onOver: one.onOver }
}

export type BudgetVerdict = { ok: true; budgetId: string | null } | { ok: false; over: number; free: number; currency: string; name: string }
/** Inside the transaction that sends an order for approval, under the lock of the budget: two orders at once do not both take the last money. */
export async function takeFromBudget(tx: Tx, input: { orgId: string; orderId: string; userId: string; departmentId: string | null; category: string | null; sum: number | null; reason: string | null; today: string }): Promise<BudgetVerdict> {
  const seen = await budgetHint(input.orgId, input, tx, input.today)
  if (!seen) return { ok: true, budgetId: null }
  await held(tx, input.orgId, seen.id)
  const now = (await budgetHint(input.orgId, input, tx, input.today)) ?? seen
  const over = input.sum === null ? 0 : Math.round((input.sum - now.free) * 100) / 100
  if (over > 0 && now.onOver === "ask" && !input.reason?.trim()) return { ok: false, over, free: now.free, currency: now.currency, name: now.category ? `${now.name}, ${now.category}` : now.name }
  if (over > 0) await tx.procurementBudgetEvent.create({ data: { organizationId: input.orgId, budgetId: now.id, kind: "over", actorId: input.userId, amount: new Prisma.Decimal(over), reason: input.reason?.trim().slice(0, 500) || null, orderId: input.orderId } })
  return { ok: true, budgetId: now.id }
}
