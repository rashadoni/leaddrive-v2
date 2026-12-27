import { prisma } from "@/lib/prisma"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { openInvoicesWhere } from "@/lib/finance/open-items"
import { loadOpenPayables } from "@/lib/finance/open-payables"
import { buildOverview, type Movement, type OverviewPeriod } from "@/lib/finance/overview"
import { organizationToday } from "@/lib/finance/today"
import { BANK_LINE_SOURCE } from "@/lib/finance/bank-statement/sources"

/** A sum smaller than this is the rounding of a partly paid invoice, not money without a date. */
const CENT = 0.005

/** Money that moved, with whom and on what document: what stands behind a figure when somebody presses it. */
export interface NamedMovement extends Movement { id: string; who: string | null; what: string | null; href: string }

type Settled = {
  id: string
  status: string; totalAmount: unknown; balanceDue: unknown; currency: string | null; issueDate: Date
  payments: Array<{ amount: unknown }>
}

/**
 * What a document says was paid on it beyond the payments recorded: all of it when somebody marked it «paid» by hand.
 * «Paid» is paid in full, whatever the balance says — the reading of /api/v1/invoices/fix-balances.
 */
function undatedPart(row: Settled, named: Pick<NamedMovement, "who" | "what" | "href">, category?: string | null): NamedMovement[] {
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

type InvoiceName = { id: string; invoiceNumber: string; recipientName: string | null; company: { name: string } | null }
type BillName = { id: string; billNumber: string; vendorName: string; category: string | null }
const invoiceName = { id: true, invoiceNumber: true, recipientName: true, company: { select: { name: true } } } as const
const billName = { id: true, billNumber: true, vendorName: true, category: true } as const
const ofInvoice = (row: InvoiceName) => ({ who: row.company?.name || row.recipientName, what: row.invoiceNumber, href: `/invoices/${row.id}` })
const ofBill = (row: BillName) => ({ who: row.vendorName, what: row.billNumber, href: `/finance/pay/bill-${row.id}` })

/** Every movement of money in a range of days — the one reading for the overview of «Finance» and for «Analytics». */
export async function loadMovements(orgId: string, within: { gte: Date; lte: Date }): Promise<{ received: NamedMovement[]; paid: NamedMovement[] }> {
  const settledSelect = { status: true, totalAmount: true, balanceDue: true, currency: true, issueDate: true, payments: { select: { amount: true } } }
  const [invoicePayments, invoices, billPayments, bills, orders, bankLines] = await Promise.all([
    prisma.invoicePayment.findMany({
      where: { organizationId: orgId, paymentDate: within, invoice: { status: { not: "refunded" } } },
      select: { id: true, amount: true, currency: true, paymentDate: true, invoice: { select: invoiceName } },
    }),
    prisma.invoice.findMany({
      where: { organizationId: orgId, status: { notIn: ["draft", "cancelled", "refunded"] }, issueDate: within },
      select: { ...settledSelect, ...invoiceName },
    }),
    prisma.billPayment.findMany({
      where: { organizationId: orgId, paymentDate: within },
      select: { id: true, amount: true, currency: true, paymentDate: true, bill: { select: billName } },
    }),
    prisma.bill.findMany({
      where: { organizationId: orgId, status: { notIn: ["draft", "cancelled"] }, issueDate: within },
      select: { ...settledSelect, ...billName },
    }),
    // Orders carried out. One that pays a bill is that bill's payment above; the others are money out like any.
    prisma.paymentRegistryEntry.findMany({
      where: { organizationId: orgId, sourceType: "payment_order", direction: "outgoing", paymentDate: within },
      select: { id: true, amount: true, currency: true, paymentDate: true, counterpartyName: true, billId: true, sourceId: true },
    }),
    // A statement's lines a person named: a fee, salaries, taxes… A transfer between own accounts is neither in nor out.
    prisma.paymentRegistryEntry.findMany({
      where: { organizationId: orgId, sourceType: BANK_LINE_SOURCE, paymentDate: within, category: { not: "bank:transfer" } },
      select: { id: true, counterpartyName: true, amount: true, currency: true, paymentDate: true, direction: true, category: true },
    }),
  ])

  // A bill can be deleted after its order was carried out: its payment goes with it, the money does not come back.
  const billIds = [...new Set(orders.flatMap((order: { billId: string | null }) => order.billId ?? []))]
  const alive = billIds.length === 0 ? [] : await prisma.bill.findMany({ where: { organizationId: orgId, id: { in: billIds } }, select: { id: true } })
  const billed = new Set(alive.map((bill: { id: string }) => bill.id))

  type Payment = { id: string; amount: unknown; currency: string | null; paymentDate: Date }
  type BankRow = Payment & { direction: string; category: string | null; counterpartyName: string | null }
  const moved = (row: Payment, named: Pick<NamedMovement, "who" | "what" | "href">, category?: string | null): NamedMovement =>
    ({ on: row.paymentDate, amount: decimalToNumber(row.amount), currency: row.currency, category, id: row.id, ...named })
  const ofBank = (row: BankRow) => ({ who: row.counterpartyName, what: null, href: "/finance?tab=bank" })
  return {
    received: [
      ...invoicePayments.map((row: Payment & { invoice: InvoiceName }) => moved(row, ofInvoice(row.invoice))),
      ...invoices.flatMap((row: Settled & InvoiceName) => undatedPart(row, ofInvoice(row))),
      ...bankLines.filter((row: BankRow) => row.direction === "incoming").map((row: BankRow) => moved(row, ofBank(row), row.category)),
    ],
    paid: [
      ...billPayments.map((row: Payment & { bill: BillName }) => moved(row, ofBill(row.bill), row.bill.category || row.bill.vendorName)),
      ...bills.flatMap((row: Settled & BillName) => undatedPart(row, ofBill(row), row.category || row.vendorName)),
      ...orders
        .filter((row: { billId: string | null }) => !row.billId || !billed.has(row.billId))
        .map((row: Payment & { counterpartyName: string; sourceId: string | null }) => moved(row, { who: row.counterpartyName, what: null, href: row.sourceId ? `/finance/pay/order-${row.sourceId}` : "/finance?tab=payments" }, row.counterpartyName)),
      ...bankLines.filter((row: BankRow) => row.direction === "outgoing").map((row: BankRow) => moved(row, ofBank(row), row.category)),
    ],
  }
}

/** The organization's day, its currency, and every figure of the overview. Inside the caller's tenant scope. */
export async function loadFinanceOverview(orgId: string, range: OverviewRange, now: Date = new Date()) {
  const within = range.days ?? { gte: new Date(Date.UTC(range.year, 0, 1)), lte: new Date(Date.UTC(range.year, 11, 31, 23, 59, 59, 999)) }
  const owedSelect = { balanceDue: true, dueDate: true, currency: true }

  const [own, org, movements, openInvoices, payables, forecast, accounts] = await Promise.all([
    resolveOrgDefaultCurrency(orgId),
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    loadMovements(orgId, within),
    prisma.invoice.findMany({ where: openInvoicesWhere(orgId, range.days), select: owedSelect }),
    loadOpenPayables(orgId, range.days),
    prisma.salesForecast.findMany({
      where: { organizationId: orgId, year: range.year, month: { gte: range.startMonth, lte: range.endMonth } },
      select: { month: true, amount: true },
    }),
    // The money on each account is the closing balance of its latest statement — now, whatever period is shown.
    prisma.bankAccount.findMany({
      where: { organizationId: orgId, isActive: true },
      select: {
        accountName: true, currency: true,
        statements: { where: { closingBalance: { not: null } }, orderBy: [{ periodTo: "desc" }, { createdAt: "desc" }], take: 1, select: { closingBalance: true, periodTo: true, createdAt: true } },
      },
    }),
  ])

  const owed = (row: { balanceDue: unknown; dueDate: Date | null; currency: string | null }) => ({ balance: decimalToNumber(row.balanceDue), dueDate: row.dueDate, currency: row.currency })
  const { today } = organizationToday(org?.settings, now)

  return {
    today,
    ...buildOverview({
      ...movements,
      receivables: openInvoices.map(owed),
      payables,
      forecast: forecast.map((row: { month: number; amount: number | null }) => ({ month: row.month, amount: row.amount ?? 0 })),
      balances: accounts.map((account: { accountName: string; currency: string; statements: Array<{ closingBalance: unknown; periodTo: Date | null; createdAt: Date }> }) => {
        const last = account.statements[0]
        return { account: account.accountName, currency: account.currency, amount: last ? decimalToNumber(last.closingBalance) : null, on: last ? last.periodTo ?? last.createdAt : null }
      }),
    }, range, own, today),
  }
}
