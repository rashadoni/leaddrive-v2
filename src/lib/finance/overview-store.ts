import { prisma } from "@/lib/prisma"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { loadAccountsNow } from "@/lib/finance/accounts-now"
import { openInvoicesWhere } from "@/lib/finance/open-items"
import { loadOpenPayables } from "@/lib/finance/open-payables"
import { NOT_CHECKED } from "@/lib/finance/money/money"
import { buildOverview, type Movement, type OverviewPeriod } from "@/lib/finance/overview"
import { organizationToday } from "@/lib/finance/today"
import { BANK_LINE_SOURCE } from "@/lib/finance/bank-statement/sources"
import { uncheckedMoves } from "@/lib/finance/bank-statement/store"

/** A sum smaller than this is the rounding of a partly paid invoice, not money without a date. */
const CENT = 0.005

/** What «Bank» says of a movement beyond its figure (lib/finance/money/store.ts). */
export interface MovementSource {
  kind: "invoicePayment" | "billPayment" | "order" | "line" | "unchecked" | "undated" | "books"
  /** The payment, the order or the bank's line itself; for a payment — also its invoice or bill. */
  id: string
  of?: string
  docKind?: "invoice" | "bill" | "order" | "books"
  method?: string | null
  /** Our account it was said to go from. */
  account?: string | null
  by?: string | null
  /** A payment of the accounting is taken back there. */
  inBooks?: boolean
  /** What it was for, as the document or the bank words it. */
  about?: string | null
  /** The statement's line behind it, answered (`decidedBy`) or still waiting for a word (`sure`) — here, or in the books. */
  line?: { id: string; account: string; by?: string | null; waits?: { sure: boolean; elsewhere?: boolean }; /** One transfer for several documents: this is a part of it. */ part?: boolean } | null
}

/** Money that moved, with whom and on what document: what stands behind a figure when somebody presses it. */
export interface NamedMovement extends Movement { id: string; who: string | null; what: string | null; href: string; source: MovementSource }
type Named = Pick<NamedMovement, "who" | "what" | "href" | "source">

type Settled = {
  id: string
  status: string; totalAmount: unknown; balanceDue: unknown; currency: string | null; issueDate: Date
  payments: Array<{ amount: unknown }>
}

/**
 * What a document says was paid on it beyond the payments recorded: all of it when somebody marked it «paid» by hand.
 * «Paid» is paid in full, whatever the balance says — the reading of /api/v1/invoices/fix-balances.
 */
function undatedPart(row: Settled, named: Named, category?: string | null): NamedMovement[] {
  const total = decimalToNumber(row.totalAmount)
  const settled = row.status === "paid" ? total : total - decimalToNumber(row.balanceDue)
  const recorded = row.payments.reduce((paid, payment) => paid + decimalToNumber(payment.amount), 0)
  if (settled - recorded <= CENT) return []
  return [{ on: row.issueDate, amount: settled - recorded, currency: row.currency, undated: true, category, id: `undated:${row.id}`, ...named }]
}

export interface OverviewRange extends OverviewPeriod {
  /** The days of the range when one was asked for; a debt is then narrowed by it too (lib/finance/open-items). */
  days?: { gte: Date; lte: Date }
}

type InvoiceName = { id: string; invoiceNumber: string; title: string | null; recipientName: string | null; company: { name: string } | null }
type BillName = { id: string; billNumber: string; title: string | null; vendorName: string; category: string | null }
const invoiceName = { id: true, invoiceNumber: true, title: true, recipientName: true, company: { select: { name: true } } } as const
const billName = { id: true, billNumber: true, title: true, vendorName: true, category: true } as const
const ofInvoice = (row: InvoiceName) => ({ who: row.company?.name || row.recipientName, what: row.invoiceNumber, href: `/invoices/${row.id}` })
const ofBill = (row: BillName) => ({ who: row.vendorName, what: row.billNumber, href: `/finance/pay/bill-${row.id}` })
const bankHref = "/finance/bank"
type StoredLine = { id: string; bankAccountId: string; decidedBy: string | null }
const lineSelect = { select: { id: true, bankAccountId: true, decidedBy: true } } as const
const partSelect = { select: { line: lineSelect } } as const
type OnLine = { bankLine: StoredLine | null; bankPart?: { line: StoredLine } | null }
const answered = ({ bankLine, bankPart }: OnLine): MovementSource["line"] => {
  const line = bankLine ?? bankPart?.line
  return line ? { id: line.id, account: line.bankAccountId, by: line.decidedBy, ...(bankPart ? { part: true } : {}) } : null
}

/**
 * Every movement of money in a range of days — the one reading for the panel of «Finance», for «Bank» and for «Analytics».
 *
 * A line of a bank statement is money from the day it is uploaded: the bank says it came or went, whether or not
 * somebody has said what it is (owner 2026-12-27, docs/mockups/finance-bank). Until it is said it stands under
 * `bank:new`. A line that most likely is a payment already written down by hand is that payment, not a second one.
 *
 * What the books moved is money here too (lib/invoices/books-link.ts): a payment made in «Бухгалтерия» is its line of the
 * statement, or stands by itself where no statement has it. Money moved between own places is `between`: in no figure.
 */
export async function loadMovements(orgId: string, within: { gte: Date; lte: Date }): Promise<{ received: NamedMovement[]; paid: NamedMovement[]; between: (NamedMovement & { direction: "in" | "out" })[] }> {
  const settledSelect = { status: true, totalAmount: true, balanceDue: true, currency: true, issueDate: true, payments: { select: { amount: true } } }
  const [invoicePayments, invoices, billPayments, bills, orders, bankLines, unchecked] = await Promise.all([
    prisma.invoicePayment.findMany({
      where: { organizationId: orgId, paymentDate: within, invoice: { status: { not: "refunded" } } },
      select: { id: true, amount: true, currency: true, paymentDate: true, paymentMethod: true, createdBy: true, erpDocumentId: true, bankLine: lineSelect, bankPart: partSelect, invoice: { select: invoiceName } },
    }),
    prisma.invoice.findMany({
      where: { organizationId: orgId, status: { notIn: ["draft", "cancelled", "refunded"] }, issueDate: within },
      select: { ...settledSelect, ...invoiceName },
    }),
    prisma.billPayment.findMany({
      where: { organizationId: orgId, paymentDate: within },
      select: { id: true, amount: true, currency: true, paymentDate: true, paymentMethod: true, createdBy: true, bankAccountId: true, bankLine: lineSelect, bankPart: partSelect, bill: { select: billName } },
    }),
    prisma.bill.findMany({
      where: { organizationId: orgId, status: { notIn: ["draft", "cancelled"] }, issueDate: within },
      select: { ...settledSelect, ...billName },
    }),
    // Orders carried out. One that pays a bill is that bill's payment above; the others are money out like any.
    prisma.paymentRegistryEntry.findMany({
      where: { organizationId: orgId, sourceType: "payment_order", direction: "outgoing", paymentDate: within },
      select: { id: true, amount: true, currency: true, paymentDate: true, counterpartyName: true, billId: true, sourceId: true, createdBy: true },
    }),
    // A statement's lines a person named: a fee, salaries, taxes… A transfer between own accounts is neither in nor out.
    prisma.paymentRegistryEntry.findMany({
      where: { organizationId: orgId, sourceType: BANK_LINE_SOURCE, paymentDate: within, category: { not: "bank:transfer" } },
      select: { id: true, counterpartyName: true, amount: true, currency: true, paymentDate: true, direction: true, category: true, description: true, bankLine: lineSelect, bankPart: partSelect },
    }),
    uncheckedMoves(orgId, within),
  ])

  type OrderRow = { id: string; amount: unknown; currency: string | null; paymentDate: Date; counterpartyName: string; billId: string | null; sourceId: string | null; createdBy: string | null }
  // A bill can be deleted after its order was carried out: its payment goes with it, the money does not come back.
  const billIds = [...new Set((orders as OrderRow[]).flatMap((order) => order.billId ?? []))]
  const orderIds = [...new Set((orders as OrderRow[]).flatMap((order) => order.sourceId ?? []))]
  type StoredOrder = { id: string; orderNumber: string; purpose: string; paymentMethod: string; bankAccountId: string | null; bankLine: StoredLine | null }
  const [alive, stored] = await Promise.all([
    billIds.length === 0 ? [] : prisma.bill.findMany({ where: { organizationId: orgId, id: { in: billIds } }, select: { id: true } }) as Promise<{ id: string }[]>,
    orderIds.length === 0 ? [] : prisma.paymentOrder.findMany({ where: { organizationId: orgId, id: { in: orderIds } }, select: { id: true, orderNumber: true, purpose: true, paymentMethod: true, bankAccountId: true, bankLine: lineSelect } }) as Promise<StoredOrder[]>,
  ])
  const billed = new Set(alive.map((bill) => bill.id))
  const orderOf = new Map(stored.map((order) => [order.id, order]))
  // A line the books have answered is confirmed by the bank; one nobody has — waits, here or there.
  const lineOf = (move: (typeof unchecked)[number]): NonNullable<MovementSource["line"]> | null => (move.line
    ? { id: move.line.id, account: move.line.bankAccountId, ...(move.books ? {} : { waits: { sure: move.sure && !move.elsewhere, elsewhere: move.elsewhere } }) } : null)
  const waits = new Map(unchecked.flatMap((move) => { const line = move.recorded && lineOf(move); return line ? [[`${move.recorded!.kind}:${move.recorded!.id}`, line] as const] : [] }))

  type Payment = { id: string; amount: unknown; currency: string | null; paymentDate: Date }
  type Written = Payment & { paymentMethod: string; createdBy: string | null } & OnLine
  type BankRow = Payment & { direction: string; category: string | null; counterpartyName: string | null; description: string | null } & OnLine
  const moved = (row: Payment, named: Named, category?: string | null): NamedMovement =>
    ({ on: row.paymentDate, amount: decimalToNumber(row.amount), currency: row.currency, category, id: row.id, ...named })
  const ofBank = (row: BankRow): Named => ({ who: row.counterpartyName === "—" ? null : row.counterpartyName, what: null, href: bankHref, source: { kind: "line", id: row.bankLine?.id ?? row.bankPart?.line.id ?? row.id, about: row.description, line: answered(row) } })
  const ofUnchecked = (move: (typeof unchecked)[number]): NamedMovement => ({
    on: move.on, amount: move.amount, currency: move.currency, category: move.books ? move.books.category : NOT_CHECKED, id: move.id, who: move.who, what: move.books?.number ?? null, href: move.books?.href ?? bankHref,
    source: move.books
      ? { kind: "books", id: move.books.documentId, docKind: "books", method: move.books.accountId ? "bank_transfer" : "cash", account: move.books.accountId, inBooks: true, about: move.what, line: lineOf(move) }
      : { kind: "unchecked", id: move.id, about: move.what, line: lineOf(move) },
  })
  const between = unchecked.filter((move) => move.books?.transfer)
  const uncounted = unchecked.filter((move) => !move.recorded && !move.books?.transfer)
  return {
    received: [
      ...(invoicePayments as (Written & { erpDocumentId: string | null; invoice: InvoiceName })[]).map((row) => moved(row, { ...ofInvoice(row.invoice), source: {
        kind: "invoicePayment", id: row.id, of: row.invoice.id, docKind: "invoice", method: row.paymentMethod, by: row.createdBy, inBooks: !!row.erpDocumentId, about: row.invoice.title, line: answered(row) ?? waits.get(`invoicePayment:${row.id}`) ?? null,
      } })),
      ...(invoices as (Settled & InvoiceName)[]).flatMap((row) => undatedPart(row, { ...ofInvoice(row), source: { kind: "undated", id: row.id, docKind: "invoice", about: row.title } })),
      ...(bankLines as BankRow[]).filter((row) => row.direction === "incoming").map((row) => moved(row, ofBank(row), row.category)),
      ...uncounted.filter((line) => line.direction === "in").map(ofUnchecked),
    ],
    paid: [
      ...(billPayments as (Written & { bankAccountId: string | null; bill: BillName })[]).map((row) => moved(row, { ...ofBill(row.bill), source: {
        kind: "billPayment", id: row.id, of: row.bill.id, docKind: "bill", method: row.paymentMethod, account: row.bankAccountId, by: row.createdBy, about: row.bill.title, line: answered(row) ?? waits.get(`billPayment:${row.id}`) ?? null,
      } }, row.bill.category || row.bill.vendorName)),
      ...(bills as (Settled & BillName)[]).flatMap((row) => undatedPart(row, { ...ofBill(row), source: { kind: "undated", id: row.id, docKind: "bill", about: row.title } }, row.category || row.vendorName)),
      ...(orders as OrderRow[])
        .filter((row) => !row.billId || !billed.has(row.billId))
        .map((row) => {
          const order = row.sourceId ? orderOf.get(row.sourceId) : undefined
          return moved(row, { who: row.counterpartyName, what: null, href: row.sourceId ? `/finance/pay/order-${row.sourceId}` : bankHref, source: {
            kind: "order", id: row.sourceId ?? row.id, docKind: "order", of: order?.orderNumber, method: order?.paymentMethod, account: order?.bankAccountId, by: row.createdBy, about: order?.purpose, line: (order ? answered(order) : null) ?? (order ? waits.get(`executedOrder:${order.id}`) : null) ?? null,
          } }, row.counterpartyName)
        }),
      ...(bankLines as BankRow[]).filter((row) => row.direction === "outgoing").map((row) => moved(row, ofBank(row), row.category)),
      ...uncounted.filter((line) => line.direction === "out").map(ofUnchecked),
    ],
    between: between.map((move) => ({ ...ofUnchecked(move), direction: move.direction })),
  }
}

/** What stands now, whatever period is shown: the debts both ways and the money on the accounts. */
async function loadStanding(orgId: string, days?: { gte: Date; lte: Date }) {
  const [openInvoices, payables, accounts] = await Promise.all([
    prisma.invoice.findMany({ where: openInvoicesWhere(orgId, days), select: { balanceDue: true, dueDate: true, currency: true } }) as Promise<{ balanceDue: unknown; dueDate: Date | null; currency: string | null }[]>,
    loadOpenPayables(orgId, days),
    loadAccountsNow(orgId),
  ])
  return {
    receivables: openInvoices.map((row) => ({ balance: decimalToNumber(row.balanceDue), dueDate: row.dueDate, currency: row.currency })),
    payables,
    balances: accounts.map((account) => ({ account: account.name, currency: account.currency, amount: account.amount, on: account.on ? new Date(`${account.on}T00:00:00.000Z`) : null })),
  }
}

/** The debts and the money of today, without a period: the top of the panel. */
export async function loadToday(orgId: string, today: Date) {
  const [own, standing] = await Promise.all([resolveOrgDefaultCurrency(orgId), loadStanding(orgId)])
  return { own, ...buildOverview({ received: [], paid: [], forecast: [], ...standing }, { year: today.getUTCFullYear(), startMonth: 1, endMonth: 0 }, own, today) }
}

/** The organization's day, its currency, and every figure of the overview. Inside the caller's tenant scope. */
export async function loadFinanceOverview(orgId: string, range: OverviewRange, now: Date = new Date()) {
  const within = range.days ?? { gte: new Date(Date.UTC(range.year, 0, 1)), lte: new Date(Date.UTC(range.year, 11, 31, 23, 59, 59, 999)) }
  const [own, org, movements, standing, forecast] = await Promise.all([
    resolveOrgDefaultCurrency(orgId),
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    loadMovements(orgId, within),
    loadStanding(orgId, range.days),
    prisma.salesForecast.findMany({
      where: { organizationId: orgId, year: range.year, month: { gte: range.startMonth, lte: range.endMonth } },
      select: { month: true, amount: true },
    }),
  ])
  const { today } = organizationToday(org?.settings, now)
  return {
    today,
    ...buildOverview({ ...movements, ...standing, forecast: forecast.map((row: { month: number; amount: number | null }) => ({ month: row.month, amount: row.amount ?? 0 })) }, range, own, today),
  }
}
