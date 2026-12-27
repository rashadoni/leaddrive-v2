/**
 * The «Finance» panel (owner 2026-12-21, mockup docs/mockups/finance-panel: «Давай»): three figures, what waits for a
 * person, and a live figure for every tile. Nothing is counted here by a rule of its own — money and debts are the
 * overview's (lib/finance/overview), the bank's lines are the «Bank» tab's, the VAT questions are the «ƏDV» tab's.
 *
 * What waits is sent short: a count of each kind and its few most urgent rows. A company with two hundred open lines
 * gets the same small answer; the whole list is in the section the kind belongs to.
 */
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { loadBank } from "@/lib/finance/bank-statement/store"
import { markOverdue } from "@/lib/finance/mark-overdue"
import { cents, chooseCurrency, daysOverdue, openBillsWhere, openInvoicesWhere } from "@/lib/finance/open-items"
import { loadFinanceOverview } from "@/lib/finance/overview-store"
import { countAsked } from "@/lib/finance/pay/store"
import { organizationToday } from "@/lib/finance/today"
import { loadVat, vatEnabled } from "@/lib/finance/vat/store"
import { ATTENTION_ROWS, type AttentionGroup, type AttentionRow, type FinancePanel } from "./panel-types"

/** A bill is «to pay» from a week before its day. */
const SOON_DAYS = 7
const DAY_MS = 86_400_000
const day = (date: Date) => date.toISOString().slice(0, 10)

export async function loadFinancePanel(orgId: string, asked: string | null, now: Date = new Date()): Promise<FinancePanel> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const { today } = organizationToday(org?.settings, now)
  await markOverdue(orgId, today)
  const year = today.getUTCFullYear()
  const soon = new Date(today.getTime() + SOON_DAYS * DAY_MS)
  const monthStart = new Date(Date.UTC(year, today.getUTCMonth(), 1))
  const lateWhere = { ...openInvoicesWhere(orgId), dueDate: { lt: today }, balanceDue: { gt: 0 } }
  const payWhere = { ...openBillsWhere(orgId), dueDate: { lte: soon }, balanceDue: { gt: 0 } }

  const [overview, bank, vatOn, late, lateCount, pay, payCount, funds, eqaime, toAgree, monthly, recurring, payments] = await Promise.all([
    loadFinanceOverview(orgId, { year, startMonth: 1, endMonth: 12 }, now),
    loadBank(orgId, "todo", null),
    vatEnabled(orgId),
    prisma.invoice.findMany({
      where: lateWhere, orderBy: [{ dueDate: "asc" }, { id: "asc" }], take: ATTENTION_ROWS,
      select: { id: true, invoiceNumber: true, balanceDue: true, currency: true, dueDate: true, company: { select: { name: true } }, contact: { select: { fullName: true } } },
    }),
    prisma.invoice.count({ where: lateWhere }),
    prisma.bill.findMany({
      where: payWhere, orderBy: [{ dueDate: "asc" }, { id: "asc" }], take: ATTENTION_ROWS,
      select: { id: true, billNumber: true, vendorName: true, balanceDue: true, currency: true, dueDate: true },
    }),
    prisma.bill.count({ where: payWhere }),
    prisma.fund.findMany({ where: { organizationId: orgId, isActive: true }, select: { currentBalance: true, currency: true } }),
    prisma.eQaimeInvoice.aggregate({ where: { organizationId: orgId }, _count: { _all: true }, _max: { portalSyncedAt: true } }),
    countAsked(orgId, now),
    prisma.monthlyBill.count({ where: { organizationId: orgId, isActive: true } }),
    prisma.recurringInvoice.count({ where: { organizationId: orgId } }),
    prisma.paymentRegistryEntry.count({ where: { organizationId: orgId, paymentDate: { gte: monthStart } } }),
  ])
  const vat = vatOn ? await loadVat(orgId, {}, now) : null

  const currency = chooseCurrency(asked, overview.currencies)
  const shown = overview.figures.find((one) => one.currency === currency) ?? overview.figures[0]
  const lines = bank.lines as Array<{ id: string; counterpartyName: string | null; purpose: string | null; amount: number; currency: string; direction: "in" | "out"; sure: boolean }>
  const waiting = bank.accounts.reduce((total: number, account: { waiting: number }) => total + account.waiting, 0)
  const question = vat?.month && vat.month.state !== "sent" && vat.month.state !== "running" ? vat.month : null
  const vatDays = question ? Math.round((Date.parse(question.due) - today.getTime()) / DAY_MS) : 0

  type Late = { id: string; invoiceNumber: string; balanceDue: unknown; currency: string; dueDate: Date | null; company: { name: string } | null; contact: { fullName: string } | null }
  type Pay = { id: string; billNumber: string; vendorName: string; balanceDue: unknown; currency: string; dueDate: Date | null }
  const groups: AttentionGroup[] = [
    {
      kind: "late", count: lateCount, sure: [],
      rows: (late as Late[]).map((row): AttentionRow => ({
        kind: "late", id: row.id, number: row.invoiceNumber, name: row.company?.name ?? row.contact?.fullName ?? "", amount: cents(decimalToNumber(row.balanceDue)),
        currency: row.currency, days: daysOverdue(row.dueDate, today),
      })),
    },
    {
      kind: "pay", count: payCount, sure: [],
      rows: (pay as Pay[]).map((row): AttentionRow => ({
        kind: "pay", id: row.id, number: row.billNumber, name: row.vendorName, amount: cents(decimalToNumber(row.balanceDue)), currency: row.currency,
        due: day(row.dueDate!), days: Math.round((row.dueDate!.getTime() - today.getTime()) / DAY_MS),
      })),
    },
    {
      kind: "vat", count: question?.questions.length ?? 0,
      sure: (question?.questions ?? []).flatMap((q) => (q.kind === "payment" && q.likely?.sure ? [q.id] : [])),
      rows: (question?.questions ?? []).slice(0, ATTENTION_ROWS).map((q): AttentionRow => ({ kind: "vat", id: q.id, month: question!.month, days: vatDays, question: q })),
    },
    {
      kind: "bank", count: waiting, sure: lines.filter((line) => line.sure).map((line) => line.id),
      // What needs a person's word comes before what one press settles.
      rows: [...lines.filter((line) => !line.sure), ...lines.filter((line) => line.sure)].slice(0, ATTENTION_ROWS).map((line): AttentionRow => ({
        kind: "bank", id: line.id, name: line.counterpartyName ?? "", purpose: line.purpose ?? "", amount: line.amount, currency: line.currency, direction: line.direction, sure: line.sure,
      })),
    },
  ]

  return {
    today: day(today),
    currency,
    currencies: overview.currencies,
    cash: shown.cash ? { amount: shown.cash.amount, on: shown.cash.on ? day(shown.cash.on) : null, unknown: shown.cash.unknown.length } : null,
    receivables: { total: shown.receivables.total, overdueTotal: shown.receivables.overdueTotal, overdueCount: shown.receivables.overdueCount },
    payables: { total: shown.payables.total, overdueTotal: shown.payables.overdueTotal, overdueCount: shown.payables.overdueCount, dueSoon: payCount },
    attention: groups.filter((group) => group.count > 0),
    tiles: {
      bank: { waiting, accounts: bank.accounts.length },
      payments: { thisMonth: payments },
      funds: {
        count: funds.length,
        total: cents((funds as Array<{ currentBalance: unknown; currency: string }>).filter((fund) => fund.currency.toUpperCase() === currency).reduce((total, fund) => total + decimalToNumber(fund.currentBalance), 0)),
      },
      eqaime: { count: eqaime._count._all, readAt: eqaime._max.portalSyncedAt?.toISOString() ?? null },
      pay: { toAgree, monthly },
      recurring: { count: recurring },
      vat: vat ? {
        month: vat.month?.month ?? null, sum: vat.month ? vat.month.lines["326"].vat - vat.month.lines["327"].vat : 0, state: vat.month?.state ?? null,
        questions: vat.month?.questions.length ?? 0, due: vat.month?.due ?? null, setUp: !!vat.profile,
      } : null,
    },
  }
}
