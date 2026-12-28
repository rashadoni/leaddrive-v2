/**
 * What «Счета» shows, read from the database (rules: src/lib/invoices/board.ts). The unpaid invoices are read whole — the
 * figures above the list are about all of them, whatever the search says; the paid and the cancelled by the page.
 * Runs inside the tenant scope of the route.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { containsInsensitive } from "@/lib/list-view"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { daysOverdue, OPEN_INVOICE_STATUSES } from "@/lib/finance/open-items"
import { organizationToday } from "@/lib/finance/today"
import type { Standing } from "@/lib/invoices/answers"
import { readStandings } from "@/lib/invoices/answers-store"
import {
  ageOf, BOARD_GROUPS, byUrgency, debtByCurrency, debtByCustomer, groupOf, groupSums, lateBy,
  type AgeBucket, type BoardGroup, type BoardRow, type CurrencyDebt, type CustomerDebt,
} from "@/lib/invoices/board"

/** More unpaid invoices than this are not added up: the screen says so instead of a short sum. */
const OPEN_MAX = 10_000
/** Customers drawn at once; the search finds the rest. */
const CUSTOMERS_MAX = 200

/** A reminder that left the company, whatever is known of it since. */
export const REMINDER_WENT = ["sent", "delivered", "read", "opened"] as const

const SELECT = {
  id: true, invoiceNumber: true, title: true, status: true, currency: true, totalAmount: true, paidAmount: true, balanceDue: true,
  dueDate: true, issueDate: true, sentAt: true, viewedAt: true, paidAt: true, recurringInvoiceId: true, recipientName: true, recipientEmail: true, documentLanguage: true,
  company: { select: { id: true, name: true, phone: true, email: true } },
  contact: { select: { id: true, fullName: true, phone: true, email: true } },
} satisfies Prisma.InvoiceSelect
type Stored = Prisma.InvoiceGetPayload<{ select: typeof SELECT }>

export interface BoardAnswer {
  /** The organization's own currency first; empty — nobody owes anything. */
  debts: CurrencyDebt[]
  /** Late invoices nobody was reminded of today: what «Gecikənlərə xatırlat» offers. */
  toRemind: number
  counts: Record<BoardGroup, number>
  /** There is not one invoice yet. */
  empty: boolean
  truncated: boolean
  groups: { id: BoardGroup; count: number; sums: { currency: string; amount: number }[]; rows: BoardRow[] }[]
}

export interface BoardQuery { group?: BoardGroup | null; age?: AgeBucket | null; currency?: string | null; search?: string; dealId?: string | null; take?: number }

const dayOf = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null)

function toRow(invoice: Stored, today: Date, own: string): BoardRow {
  const balance = decimalToNumber(invoice.balanceDue)
  const lateDays = daysOverdue(invoice.dueDate, today)
  const { company, contact } = invoice
  return {
    id: invoice.id, number: invoice.invoiceNumber, title: invoice.title, status: invoice.status,
    group: groupOf(invoice.status, balance, lateDays), late: lateBy(invoice.dueDate, today), age: ageOf(lateDays),
    customer: {
      key: company ? `c:${company.id}` : contact ? `p:${contact.id}` : `n:${(invoice.recipientName ?? "").trim()}`,
      companyId: company?.id ?? null, name: company?.name ?? contact?.fullName ?? (invoice.recipientName?.trim() || null),
      person: company ? contact?.fullName ?? null : null, phone: contact?.phone || company?.phone || null,
      email: invoice.recipientEmail || contact?.email || company?.email || null,
    },
    currency: (invoice.currency || own).toUpperCase(), total: decimalToNumber(invoice.totalAmount), paid: decimalToNumber(invoice.paidAmount), balance,
    dueDate: dayOf(invoice.dueDate), issueDate: dayOf(invoice.issueDate), sentAt: invoice.sentAt?.toISOString() ?? null, viewedAt: invoice.viewedAt?.toISOString() ?? null,
    language: invoice.documentLanguage, recurring: !!invoice.recurringInvoiceId, reminded: null, payment: null, said: null,
  }
}

function searchWhere(search: string | undefined): Prisma.InvoiceWhereInput | null {
  const term = search?.trim()
  if (!term) return null
  const has = containsInsensitive(term)
  return { OR: [{ invoiceNumber: has }, { title: has }, { recipientName: has }, { company: { name: has } }, { contact: { fullName: has } }] }
}

/** The last reminder, the last payment and the customer's own word of the rows that are shown. */
async function told(orgId: string, rows: BoardRow[], today: Date): Promise<BoardRow[]> {
  const unpaid = rows.filter((row) => row.group === "late" || row.group === "wait").map((row) => row.id)
  const paid = rows.filter((row) => row.group === "paid").map((row) => row.id)
  const [reminders, payments, stands] = await Promise.all([
    unpaid.length === 0 ? [] : prisma.invoiceReminder.findMany({ where: { organizationId: orgId, invoiceId: { in: unpaid }, status: { in: [...REMINDER_WENT] } }, orderBy: { createdAt: "desc" }, distinct: ["invoiceId"], select: { invoiceId: true, createdAt: true, channel: true, status: true, repliedAt: true } }),
    paid.length === 0 ? [] : prisma.invoicePayment.findMany({ where: { organizationId: orgId, invoiceId: { in: paid } }, orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }], distinct: ["invoiceId"], select: { invoiceId: true, paymentDate: true, paymentMethod: true } }),
    readStandings(orgId, unpaid, today.toISOString().slice(0, 10)),
  ]) as [{ invoiceId: string; createdAt: Date; channel: string; status: string; repliedAt: Date | null }[], { invoiceId: string; paymentDate: Date; paymentMethod: string }[], Map<string, Standing>]
  const reminded = new Map(reminders.map((row) => [row.invoiceId, { at: row.createdAt.toISOString(), channel: row.channel, ...(row.status === "read" ? { read: true } : {}), ...(row.repliedAt ? { answered: row.repliedAt.toISOString() } : {}) }]))
  const payment = new Map(payments.map((row) => [row.invoiceId, { at: row.paymentDate.toISOString().slice(0, 10), method: row.paymentMethod }]))
  const said = (id: string): BoardRow["said"] => { const now = stands.get(id); return now ? { kind: now.answer.kind, day: now.answer.day, passed: now.passed } : null }
  return rows.map((row) => ({ ...row, reminded: reminded.get(row.id) ?? null, payment: payment.get(row.id) ?? null, said: said(row.id) }))
}

async function openRows(orgId: string, today: Date, own: string, extra?: Prisma.InvoiceWhereInput | null): Promise<BoardRow[]> {
  const invoices: Stored[] = await prisma.invoice.findMany({
    where: { organizationId: orgId, status: { in: OPEN_INVOICE_STATUSES }, ...(extra ? { AND: [extra] } : {}) }, select: SELECT, take: OPEN_MAX + 1, orderBy: { dueDate: "asc" },
  })
  return invoices.map((invoice) => toRow(invoice, today, own))
}

async function scene(orgId: string, now: Date) {
  const [org, own] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }) as Promise<{ settings: unknown } | null>,
    resolveOrgDefaultCurrency(orgId),
  ])
  return { today: organizationToday(org?.settings, now).today, own }
}

/** A bar of the band counts unpaid invoices of its age in its currency; nothing pressed — every invoice. */
const inAge = (query: Pick<BoardQuery, "age" | "currency">, row: BoardRow): boolean =>
  query.age == null || ((row.group === "late" || row.group === "wait") && row.age === query.age && (!query.currency || row.currency === query.currency))

export async function loadInvoiceBoard(orgId: string, query: BoardQuery, now = new Date()): Promise<BoardAnswer> {
  const { today, own } = await scene(orgId, now)
  const narrow: Prisma.InvoiceWhereInput[] = [searchWhere(query.search), query.dealId ? { dealId: query.dealId } : null].filter((part): part is Prisma.InvoiceWhereInput => !!part)
  const all = await openRows(orgId, today, own)
  const found = narrow.length > 0 ? new Set((await openRows(orgId, today, own, { AND: narrow })).map((row) => row.id)) : null
  const take = Math.min(Math.max(query.take ?? 20, 1), 500)
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))

  const open = all.filter((row) => (!found || found.has(row.id)) && inAge(query, row))
  const statuses: Record<"draft" | "paid" | "off", Prisma.InvoiceWhereInput> = {
    draft: { status: "draft" },
    // In the whole list — what came in this month; pressed by itself — every paid invoice.
    paid: { status: "paid", ...(query.group === "paid" || narrow.length > 0 ? {} : { paidAt: { gte: monthStart } }) },
    off: { status: { in: ["cancelled", "refunded"] } },
  }
  const shown = BOARD_GROUPS.filter((id) => (query.group ? id === query.group : true) && (query.age == null || id === "late" || id === "wait"))
  const groups = await Promise.all(shown.map(async (id) => {
    if (id === "late" || id === "wait") {
      const rows = open.filter((row) => row.group === id).sort(byUrgency)
      return { id, count: rows.length, sums: groupSums(rows), rows: rows.slice(0, take) }
    }
    const where: Prisma.InvoiceWhereInput = { organizationId: orgId, ...statuses[id], ...(narrow.length > 0 ? { AND: narrow } : {}) }
    const [rows, count, sums] = await Promise.all([
      prisma.invoice.findMany({ where, select: SELECT, take, orderBy: id === "paid" ? [{ paidAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }] : { createdAt: "desc" } }) as Promise<Stored[]>,
      prisma.invoice.count({ where }) as Promise<number>,
      prisma.invoice.groupBy({ by: ["currency"], where, _sum: { totalAmount: true } }) as unknown as Promise<{ currency: string | null; _sum: { totalAmount: Prisma.Decimal | null } }[]>,
    ])
    return {
      id, count, rows: rows.map((invoice) => toRow(invoice, today, own)),
      sums: sums.map((row) => ({ currency: (row.currency || own).toUpperCase(), amount: decimalToNumber(row._sum.totalAmount ?? 0) })).sort((a, b) => b.amount - a.amount),
    }
  }))

  const late = all.filter((row) => row.group === "late")
  const [byStatus, today_] = await Promise.all([
    prisma.invoice.groupBy({ by: ["status"], where: { organizationId: orgId }, _count: { _all: true } }) as unknown as Promise<{ status: string; _count: { _all: number } }[]>,
    remindedToday(orgId, late.map((row) => row.id), now),
  ])
  const of = (...names: string[]) => byStatus.filter((row) => names.includes(row.status)).reduce((sum, row) => sum + row._count._all, 0)
  const rows = await told(orgId, groups.flatMap((group) => group.rows), today)
  const byId = new Map(rows.map((row) => [row.id, row]))
  return {
    debts: debtByCurrency(all, own),
    toRemind: late.filter((row) => !today_.has(row.id)).length,
    counts: { late: late.length, wait: all.length - late.length, draft: of("draft"), paid: of("paid"), off: of("cancelled", "refunded") },
    empty: byStatus.length === 0, truncated: all.length > OPEN_MAX,
    groups: groups.filter((group) => group.count > 0).map((group) => ({ ...group, rows: group.rows.map((row) => byId.get(row.id) ?? row) })),
  }
}

/** Who was already written to today — by a person or by the plan: «Gecikənlərə xatırlat» leaves them out. */
export async function remindedToday(orgId: string, invoiceIds: readonly string[], now: Date): Promise<Set<string>> {
  if (invoiceIds.length === 0) return new Set()
  const since = new Date(now.getTime() - 20 * 3_600_000)
  const rows: { invoiceId: string }[] = await prisma.invoiceReminder.findMany({
    where: { organizationId: orgId, invoiceId: { in: [...invoiceIds] }, status: { in: ["sending", ...REMINDER_WENT] }, createdAt: { gte: since } }, select: { invoiceId: true },
  })
  return new Set(rows.map((row) => row.invoiceId))
}

/** «Kimə xatırladaq?»: the late invoices not reminded of today, the longest late first. */
export async function loadLateToRemind(orgId: string, now = new Date()): Promise<BoardRow[]> {
  const { today, own } = await scene(orgId, now)
  const late = (await openRows(orgId, today, own)).filter((row) => row.group === "late").sort(byUrgency)
  const done = await remindedToday(orgId, late.map((row) => row.id), now)
  return late.filter((row) => !done.has(row.id)).slice(0, 100)
}

/** «Müştərilər»: who owes, how much and for how long. */
export async function loadCustomerDebts(orgId: string, search: string | undefined, now = new Date()): Promise<{ customers: CustomerDebt[]; count: number }> {
  const { today, own } = await scene(orgId, now)
  const customers = debtByCustomer(await openRows(orgId, today, own, searchWhere(search)), own)
  return { customers: customers.slice(0, CUSTOMERS_MAX), count: customers.length }
}

/** Every invoice of what is picked on the screen — group, bar of the band, search, deal — for the Excel file, in its order. */
export async function loadBoardForFile(orgId: string, query: Omit<BoardQuery, "take">, now = new Date()): Promise<BoardRow[]> {
  const { today, own } = await scene(orgId, now)
  const narrow: Prisma.InvoiceWhereInput[] = [searchWhere(query.search), query.dealId ? { dealId: query.dealId } : null].filter((part): part is Prisma.InvoiceWhereInput => !!part)
  const invoices: Stored[] = await prisma.invoice.findMany({ where: { organizationId: orgId, ...(narrow.length > 0 ? { AND: narrow } : {}) }, select: SELECT, take: OPEN_MAX, orderBy: { createdAt: "desc" } })
  const rows = invoices.map((invoice) => toRow(invoice, today, own)).filter((row) => (!query.group || row.group === query.group) && inAge(query, row))
  return BOARD_GROUPS.flatMap((id) => { const of = rows.filter((row) => row.group === id); return id === "late" || id === "wait" ? of.sort(byUrgency) : of })
}
