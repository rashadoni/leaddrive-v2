/**
 * What «Biz ödəyirik» shows, read from the database (rules: board.ts). What is still to be paid is read whole: the figures
 * above the list are about all of it, whatever the search says. Runs inside the tenant scope of the route.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { filterEntityFields, getFieldPermissions } from "@/lib/field-filter"
import { loadAccountsNow } from "@/lib/finance/accounts-now"
import { billRefusalOf } from "@/lib/finance/e-qaime-analysis"
import { billTitle } from "@/lib/finance/e-qaime-bill"
import type { EnvelopeOf } from "@/lib/finance/envelopes/plan"
import { envelopesToPayFrom } from "@/lib/finance/envelopes/store"
import { markOverdue } from "@/lib/finance/mark-overdue"
import { cents, OPEN_BILL_STATUSES, openBillsWhere } from "@/lib/finance/open-items"
import { organizationToday } from "@/lib/finance/today"
import {
  bucketOf, consentState, duesOf, groupOf, lateBy, moneyAhead, OWED_GROUPS, readPayApproval, sortRows,
  type CurrencyDue, type MoneyAhead, type PayAccount, type PayApproval, type PayRow,
} from "@/lib/finance/pay/board"
import { billsInBooks, debtsOnlyInBooks, eQaimeReceived, stillOwed, type BillInBooks, type BooksDebt } from "@/lib/invoices/books-link"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { checkPermission, isAdmin, type Role } from "@/lib/permissions"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { orgRoleAccess } from "@/lib/role-access-server"

/** Who is asking: what is «own», and whose consent it is. */
export interface PayReader { orgId: string; userId: string | null; role: string }

/** More than this is not added up: the screen says so instead of a short sum. */
const OPEN_MAX = 5_000
/** «Earlier payments too»: the newest of them. */
const PAID_MAX = 500
/** An invoice older than this was most likely paid long ago: it is found in «E-qaimə», not asked about here. */
const E_QAIME_DAYS = 30
/** Cancelled ones stay in sight for a while: one pressed by mistake can be brought back. */
const OFF_DAYS = 30
const DAY_MS = 86_400_000
const dayOf = (date: Date) => date.toISOString().slice(0, 10)

const LINE_SEEN = { select: { id: true, bookedAt: true, bankAccount: { select: { accountName: true } } } } as const
/** The bank's line a payment is, or is a part of (one transfer for several bills). */
export const lineOf = <Line>(payment: { bankLine: Line | null; bankPart: { line: Line } | null }): Line | null => payment.bankLine ?? payment.bankPart?.line ?? null

export const BILL_SELECT = {
  id: true, billNumber: true, title: true, status: true, currency: true, totalAmount: true, paidAmount: true, balanceDue: true, dueDate: true, issueDate: true,
  vendorId: true, vendorName: true, category: true, notes: true, createdBy: true, createdAt: true, updatedAt: true, monthlyBillId: true, approvalAskedAt: true, approvedAt: true, approvedBy: true, refusedAt: true, refusedBy: true, refusalReason: true,
  eQaime: { select: { id: true, serialNumber: true, issuedAt: true, items: true, netAmount: true, vatAmount: true, totalAmount: true, ownName: true, ownVoen: true, counterpartyName: true, counterpartyVoen: true, pdfFile: true } },
  files: { select: { id: true, fileName: true, fileSize: true, mimeType: true, createdAt: true }, orderBy: { createdAt: "asc" } },
  payments: { select: { id: true, amount: true, currency: true, paymentDate: true, createdAt: true, paymentMethod: true, reference: true, createdBy: true, bankAccount: { select: { id: true, accountName: true } }, bankLine: LINE_SEEN, bankPart: { select: { line: LINE_SEEN } } }, orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }] },
} satisfies Prisma.BillSelect
export type StoredBill = Prisma.BillGetPayload<{ select: typeof BILL_SELECT }>

export const ORDER_SELECT = {
  id: true, orderNumber: true, purpose: true, status: true, currency: true, amount: true, counterpartyId: true, counterpartyName: true, bankDetails: true, bankAccountId: true, paymentMethod: true, billId: true,
  createdBy: true, createdAt: true, updatedAt: true, approvedAt: true, approvedBy: true, executedAt: true, rejectedAt: true, rejectionReason: true, bankLine: { select: { id: true, bookedAt: true, bankAccount: { select: { accountName: true } } } },
} satisfies Prisma.PaymentOrderSelect
export type StoredOrder = Prisma.PaymentOrderGetPayload<{ select: typeof ORDER_SELECT }>

const E_QAIME_SELECT = {
  id: true, direction: true, kind: true, status: true, serialNumber: true, issuedAt: true, totalAmount: true, items: true, counterpartyVoen: true, counterpartyName: true, counterpartyCompany: { select: { id: true, name: true } },
  netAmount: true, vatAmount: true, ownName: true, ownVoen: true, pdfFile: true, payHiddenAt: true,
} satisfies Prisma.EQaimeInvoiceSelect
export type StoredEQaime = Prisma.EQaimeInvoiceGetPayload<{ select: typeof E_QAIME_SELECT }>

/** The company, its day, its currency and its rule: every row is read against the same four. */
export interface PayScene { today: Date; own: string; rule: PayApproval; names: Map<string, string> }

export async function payScene(orgId: string, now: Date): Promise<PayScene> {
  const [org, own] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }) as Promise<{ settings: unknown } | null>,
    resolveOrgDefaultCurrency(orgId),
  ])
  return { today: organizationToday(org?.settings, now).today, own, rule: readPayApproval(org?.settings), names: new Map() }
}

/** The payments that wait for a consent, as the list groups them — for the panel: to whom and how much. */
export async function loadAsked(orgId: string, now: Date): Promise<{ party: string; amount: number; currency: string }[]> {
  const [scene, orders] = await Promise.all([
    payScene(orgId, now),
    prisma.paymentOrder.findMany({ where: { organizationId: orgId, status: "pending_approval" }, select: { billId: true, counterpartyName: true, amount: true, currency: true } }) as Promise<{ billId: string | null; counterpartyName: string; amount: number; currency: string }[]>,
  ])
  const waiting = new Set(orders.flatMap((order) => (order.billId ? [order.billId] : [])))
  const alone = orders.filter((order) => !order.billId).map((order) => ({ party: order.counterpartyName, amount: cents(order.amount), currency: order.currency.toUpperCase() }))
  if (scene.rule === null && !waiting.size) return alone
  const bills: { id: string; vendorName: string; totalAmount: unknown; balanceDue: unknown; currency: string }[] = await prisma.bill.findMany({
    where: { ...openBillsWhere(orgId), approvedAt: null, ...(scene.rule === null ? { id: { in: [...waiting] } } : {}) }, select: { id: true, vendorName: true, totalAmount: true, balanceDue: true, currency: true },
  })
  const books = await billsInBooks(orgId, bills.map((bill) => bill.id))
  const left = (bill: (typeof bills)[number]) => stillOwed(decimalToNumber(bill.balanceDue), books.get(bill.id))
  const asked = bills.filter((bill) => left(bill) > 0 && consentState({ total: decimalToNumber(bill.totalAmount), currency: bill.currency, approvedAt: null, refusedAt: null, orderPending: waiting.has(bill.id) }, scene.rule, scene.own) === "asked")
  return [...alone, ...asked.map((bill) => ({ party: bill.vendorName, amount: cents(left(bill)), currency: bill.currency.toUpperCase() }))].sort((x, y) => y.amount - x.amount)
}

/** The names of the people the rows mention, those who left included. */
export async function nameThem(scene: PayScene, orgId: string, ids: readonly (string | null | undefined)[]): Promise<void> {
  const missing = [...new Set(ids.filter((id): id is string => !!id && !scene.names.has(id)))]
  if (missing.length === 0) return
  const people: { id: string; name: string | null; email: string }[] = await prisma.user.findMany({ where: { organizationId: orgId, id: { in: missing } }, select: { id: true, name: true, email: true } })
  for (const person of people) scene.names.set(person.id, person.name || person.email)
}

type Pending = { billId: string | null; status: string; approvedAt: Date | null; approvedBy: string | null }

export function billRow(bill: StoredBill, scene: PayScene, reader: PayReader, order: Pending | null = null, books: BillInBooks | null = null): PayRow {
  const total = decimalToNumber(bill.totalAmount)
  const owed = decimalToNumber(bill.balanceDue)
  const balance = cents(stillOwed(owed, books))
  const currency = bill.currency.toUpperCase()
  // An order of the old kind beside the bill: its answer is the bill's until the bill has one of its own.
  const approvedAt = bill.approvedAt ?? (order?.status === "approved" ? order.approvedAt ?? bill.createdAt : null)
  const approvedBy = bill.approvedAt ? bill.approvedBy : order?.status === "approved" ? order.approvedBy : null
  const state = consentState({ total, currency, approvedAt, refusedAt: bill.refusedAt, orderPending: order?.status === "pending_approval" }, scene.rule, scene.own)
  const late = lateBy(bill.dueDate, scene.today)
  const bucket = bucketOf(late, scene.today)
  const last = bill.payments[0]
  return {
    key: `bill-${bill.id}`, kind: "bill", number: bill.billNumber, title: bill.title,
    party: { companyId: bill.vendorId, name: bill.vendorName, phone: null },
    currency, total, paid: balance < owed ? cents(total - balance) : decimalToNumber(bill.paidAmount), balance,
    dueDate: bill.dueDate ? dayOf(bill.dueDate) : null, day: dayOf(bill.issueDate),
    source: bill.eQaime ? "eqaime" : bill.monthlyBillId ? "monthly" : bill.files.length > 0 ? "file" : "hand",
    group: groupOf({ kind: "bill", status: bill.status, balance, consent: state, bucket }), late, bucket,
    consent: {
      state, by: (bill.refusedAt ? bill.refusedBy : approvedBy) ? scene.names.get((bill.refusedAt ? bill.refusedBy : approvedBy)!) ?? null : null,
      at: (bill.refusedAt ?? approvedAt)?.toISOString() ?? null, reason: bill.refusalReason,
    },
    own: !isAdmin(reader.role as Role) && !!bill.createdBy && bill.createdBy === reader.userId,
    payment: balance < owed && books?.settledOn ? { at: books.settledOn, confirmed: true } : last ? { at: dayOf(last.paymentDate), confirmed: !!lineOf(last) } : null,
    books: books && { number: books.number, href: books.href, payHref: books.payHref, left: books.left },
  }
}

/** These bills as «Biz ödəyirik» shows them, by their id: another screen says of a payment what that list says. */
export async function loadBillRows(reader: PayReader, ids: readonly string[], now = new Date()): Promise<Map<string, PayRow>> {
  if (ids.length === 0) return new Map()
  const { orgId } = reader
  const [scene, bills, linked, held] = await Promise.all([
    payScene(orgId, now),
    prisma.bill.findMany({ where: { organizationId: orgId, id: { in: [...ids] } }, select: BILL_SELECT }) as Promise<StoredBill[]>,
    prisma.paymentOrder.findMany({ where: { organizationId: orgId, billId: { in: [...ids] }, status: { in: ["pending_approval", "approved"] } }, select: { billId: true, status: true, approvedAt: true, approvedBy: true } }) as Promise<Pending[]>,
    billsInBooks(orgId, ids),
  ])
  await nameThem(scene, orgId, [...bills.flatMap((bill) => [bill.approvedBy, bill.refusedBy]), ...linked.map((order) => order.approvedBy)])
  const beside = new Map(linked.map((order) => [order.billId!, order]))
  return new Map(bills.map((bill) => [bill.id, billRow(bill, scene, reader, beside.get(bill.id) ?? null, held.get(bill.id) ?? null)]))
}

export function orderRow(order: StoredOrder, scene: PayScene, reader: PayReader): PayRow {
  const state = order.status === "rejected" ? "refused" as const : order.status === "pending_approval" ? "asked" as const : order.status === "draft" ? "none" as const : "given" as const
  const paid = order.status === "executed"
  // An order says «pay it», not «pay it by»: it stands with this week's until it is carried out.
  const bucket = 1 as const
  return {
    key: `order-${order.id}`, kind: "order", number: order.orderNumber, title: order.purpose,
    party: { companyId: order.counterpartyId, name: order.counterpartyName, phone: null },
    currency: order.currency.toUpperCase(), total: cents(order.amount), paid: paid ? cents(order.amount) : 0, balance: paid ? 0 : cents(order.amount),
    dueDate: null, day: dayOf(order.createdAt), source: "order",
    group: groupOf({ kind: "order", status: order.status, balance: paid ? 0 : order.amount, consent: state, bucket }), late: null, bucket,
    consent: { state, by: state === "given" && order.approvedBy ? scene.names.get(order.approvedBy) ?? null : null, at: (order.rejectedAt ?? order.approvedAt)?.toISOString() ?? null, reason: order.rejectionReason },
    own: !isAdmin(reader.role as Role) && !!order.createdBy && order.createdBy === reader.userId,
    payment: order.executedAt ? { at: dayOf(order.executedAt), confirmed: !!order.bankLine } : null, books: null,
  }
}

export function eQaimeRow(invoice: StoredEQaime, scene: PayScene): PayRow {
  const total = cents(decimalToNumber(invoice.totalAmount))
  return {
    key: `eqaime-${invoice.id}`, kind: "eqaime", number: invoice.serialNumber, title: billTitle(invoice.items, invoice.serialNumber),
    party: { companyId: invoice.counterpartyCompany?.id ?? null, name: invoice.counterpartyCompany?.name ?? invoice.counterpartyName, phone: null },
    currency: "AZN", total, paid: 0, balance: total, dueDate: null, day: dayOf(invoice.issuedAt), source: "eqaime", group: "new", late: null, bucket: bucketOf(null, scene.today),
    consent: { state: "none", by: null, at: null, reason: null }, own: false, payment: null, books: null,
  }
}

/** Purchases that came through e-qaimə and stand in no list of debts yet. */
export async function loadUnseenEQaime(orgId: string, today: Date, only?: string): Promise<StoredEQaime[]> {
  const rows: StoredEQaime[] = await prisma.eQaimeInvoice.findMany({
    where: { organizationId: orgId, direction: "inbox", billId: null, ...(only ? { id: only } : { payHiddenAt: null, issuedAt: { gte: new Date(today.getTime() - E_QAIME_DAYS * DAY_MS) } }) },
    select: E_QAIME_SELECT, orderBy: { issuedAt: "desc" }, take: 200,
  })
  const received = await eQaimeReceived(orgId, rows.map((row) => row.id))
  return rows.filter((row) => billRefusalOf(row) === null && !received.has(row.id))
}

export interface PayBoardAnswer {
  today: string
  currency: string
  rows: PayRow[]
  dues: CurrencyDue[]
  accounts: PayAccount[]
  money: MoneyAhead
  rule: PayApproval
  /** May this person change the rule: an administrator. */
  mayRule: boolean
  /** The people a consent is asked of, in words: the only administrator by name, or nobody's name when there are several. */
  approver: string | null
  /** What the bank needs to pay each supplier: by the card's id. */
  requisites: Record<string, PayRequisites>
  /** Nothing was ever paid here: the screen tells what it is for. */
  empty: boolean
  /** «Earlier payments too» would show more than this month's. */
  earlier: boolean
  truncated: boolean
  /** Debts to suppliers only «Бухгалтерия» knows of, in no sum here; null — the company keeps no books in the program. */
  books: BooksDebt | null
  /** Money set aside that a payment may be taken from (src/lib/finance/envelopes). */
  envelopes: EnvelopeOf[]
}

export async function loadPayBoard(reader: PayReader, options: { allPaid?: boolean } = {}, now = new Date()): Promise<PayBoardAnswer> {
  const { orgId } = reader
  const scene = await payScene(orgId, now)
  await markOverdue(orgId, scene.today)
  const month = new Date(Date.UTC(scene.today.getUTCFullYear(), scene.today.getUTCMonth(), 1))
  const lately = new Date(scene.today.getTime() - OFF_DAYS * DAY_MS)
  const paidNow = options.allPaid ? {} : { OR: [{ paidAt: { gte: month } }, { payments: { some: { paymentDate: { gte: month } } } }] }
  const [held, onlyThere, envelopes] = await Promise.all([billsInBooks(orgId), debtsOnlyInBooks(orgId), envelopesToPayFrom(orgId, dayOf(scene.today))])
  const [open, paid, off, orders, executed, eqaime, linked, accounts, admins, anyPaid] = await Promise.all([
    prisma.bill.findMany({ where: { organizationId: orgId, status: { in: [...OPEN_BILL_STATUSES, "draft"] } }, select: BILL_SELECT, orderBy: { dueDate: "asc" }, take: OPEN_MAX + 1 }),
    prisma.bill.findMany({ where: { organizationId: orgId, status: "paid", ...paidNow }, select: BILL_SELECT, orderBy: [{ paidAt: { sort: "desc", nulls: "last" } }, { issueDate: "desc" }], take: PAID_MAX }),
    prisma.bill.findMany({ where: { organizationId: orgId, status: "cancelled", updatedAt: { gte: lately } }, select: BILL_SELECT, orderBy: { updatedAt: "desc" }, take: 50 }),
    prisma.paymentOrder.findMany({ where: { organizationId: orgId, billId: null, OR: [{ status: { in: ["draft", "pending_approval", "approved", "rejected"] } }, { status: "cancelled", updatedAt: { gte: lately } }] }, select: ORDER_SELECT, orderBy: { createdAt: "desc" }, take: OPEN_MAX }),
    prisma.paymentOrder.findMany({ where: { organizationId: orgId, billId: null, status: "executed", ...(options.allPaid ? {} : { executedAt: { gte: month } }) }, select: ORDER_SELECT, orderBy: { executedAt: "desc" }, take: PAID_MAX }),
    loadUnseenEQaime(orgId, scene.today),
    prisma.paymentOrder.findMany({ where: { organizationId: orgId, billId: { not: null }, status: { in: ["pending_approval", "approved"] } }, select: { billId: true, status: true, approvedAt: true, approvedBy: true }, orderBy: { createdAt: "asc" } }),
    loadAccountsNow(orgId),
    prisma.user.findMany({ where: { organizationId: orgId, role: "admin", isActive: true }, select: { id: true, name: true, email: true }, take: 2 }),
    options.allPaid ? Promise.resolve(null) : prisma.bill.findFirst({ where: { organizationId: orgId, status: "paid", NOT: paidNow }, select: { id: true } }),
  ]) as [StoredBill[], StoredBill[], StoredBill[], StoredOrder[], StoredOrder[], StoredEQaime[], Pending[], PayAccount[], { id: string; name: string | null; email: string }[], { id: string } | null]
  // Paid in the books long ago: with the earlier payments, as those paid here.
  const before = (bill: StoredBill) => { const books = held.get(bill.id); return !options.allPaid && !!books && books.left <= 0 && (books.settledOn ?? "") < dayOf(month) }
  const bills = [...open.slice(0, OPEN_MAX).filter((bill) => !before(bill)), ...paid, ...off]
  const allOrders = [...orders, ...executed]
  await nameThem(scene, orgId, [...bills.flatMap((bill) => [bill.approvedBy, bill.refusedBy]), ...allOrders.map((order) => order.approvedBy), ...linked.map((order) => order.approvedBy)])
  const beside = new Map(linked.map((order) => [order.billId!, order]))
  const rows = sortRows([
    ...bills.map((bill) => billRow(bill, scene, reader, beside.get(bill.id) ?? null, held.get(bill.id) ?? null)),
    ...allOrders.map((order) => orderRow(order, scene, reader)),
    ...eqaime.map((invoice) => eQaimeRow(invoice, scene)),
  ])
  // Whom we owe: the phone in the list and the requisites under «Pay», as far as this role reads a company's card.
  const cards = await loadRequisites(reader, rows.filter((row) => OWED_GROUPS.includes(row.group) && row.party.companyId).map((row) => row.party))
  for (const row of rows) if (row.party.companyId) row.party.phone = cards.get(row.party.companyId)?.phone ?? null
  const dues = duesOf(rows, scene.own)
  const currency = dues[0]?.currency ?? scene.own
  return {
    today: dayOf(scene.today), currency, rows, dues, accounts, money: moneyAhead(accounts, rows, currency), rule: scene.rule, requisites: Object.fromEntries(cards), mayRule: isAdmin(reader.role as Role),
    approver: admins.length === 1 ? admins[0].name || admins[0].email : null, empty: rows.length === 0 && !anyPaid, earlier: !!anyPaid || (!options.allPaid && open.some(before)), truncated: open.length > OPEN_MAX, books: onlyThere?.owe ?? null, envelopes,
  }
}

// ─── The supplier's requisites ───────────────────────────────────────────────

export interface PayRequisites { name: string; voen: string | null; account: string | null; bank: string | null; bankCode: string | null; swift: string | null; phone: string | null; companyId: string | null; note: string | null }

/** The supplier's own card, as far as this role reads it; a name without a card is all there is. */
export async function loadRequisites(reader: PayReader, parties: readonly { companyId: string | null; name: string }[]): Promise<Map<string, PayRequisites>> {
  const bare = (party: { companyId: string | null; name: string }): PayRequisites => ({ name: party.name, voen: null, account: null, bank: null, bankCode: null, swift: null, phone: null, companyId: party.companyId, note: null })
  const answer = new Map(parties.map((party) => [party.companyId ?? party.name, bare(party)]))
  const ids = [...new Set(parties.flatMap((party) => party.companyId ?? []))]
  if (ids.length === 0 || !checkPermission(reader.role as Role, "companies", "read", orgRoleAccess(reader.orgId))) return answer
  const [cards, fields] = await Promise.all([
    prisma.company.findMany({ where: { organizationId: reader.orgId, id: { in: ids } }, select: { id: true, name: true, voen: true, phone: true, bankName: true, bankCode: true, bankSwift: true, bankAccount: true } }),
    getFieldPermissions(reader.orgId, reader.role, "company"),
  ])
  for (const card of cards as { id: string; name: string }[]) {
    const seen = filterEntityFields(card, fields, reader.role) as Record<string, string | null | undefined>
    const text = (key: string) => seen[key]?.trim() || null
    answer.set(card.id, { ...answer.get(card.id)!, voen: text("voen"), account: text("bankAccount"), bank: text("bankName"), bankCode: text("bankCode"), swift: text("bankSwift"), phone: text("phone") })
  }
  return answer
}
