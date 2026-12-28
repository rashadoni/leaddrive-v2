/**
 * The «Finance» panel (owner 2026-12-27, docs/mockups/finance-bank — «Давай, строй»): the money there is, the debts both
 * ways and what is left if everybody pays; what waits for a person today; a live figure for every section. Nothing is
 * counted here by a rule of its own — money and debts are the overview's (overview-store.ts), the bank's movements are
 * those of «Bank», the consents are those of «Biz ödəyirik», the VAT questions are the «ƏDV» tab's.
 */
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { loadCashNow } from "@/lib/finance/accounts-now"
import { loadBank } from "@/lib/finance/bank-statement/store"
import { markOverdue } from "@/lib/finance/mark-overdue"
import { cents, openBillsWhere, openInvoicesWhere } from "@/lib/finance/open-items"
import { loadToday } from "@/lib/finance/overview-store"
import { loadAsked, loadUnseenEQaime } from "@/lib/finance/pay/store"
import { organizationToday } from "@/lib/finance/today"
import { loadVat, vatEnabled } from "@/lib/finance/vat/store"
import { billsInBooks, debtsOnlyInBooks, paymentsBooksWaitFor, stillOwed } from "@/lib/invoices/books-link"
import type { FinancePanel, PanelFigures, Sum, TodoItem } from "./panel-types"

/** A bill is «to pay» from a week before its day. */
const SOON_DAYS = 7
const DAY_MS = 86_400_000
const day = (date: Date) => date.toISOString().slice(0, 10)

interface Part { who: string | null; amount: number; currency: string }

const sumsOf = (parts: readonly Part[]): Sum[] => {
  const by = new Map<string, number>()
  for (const part of parts) by.set(part.currency, cents((by.get(part.currency) ?? 0) + part.amount))
  return [...by].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => b.amount - a.amount)
}
/** Whose part is the largest, all their documents together. */
function largest(parts: readonly Part[]): string | null {
  const by = new Map<string, number>()
  for (const part of parts) if (part.who) by.set(part.who, (by.get(part.who) ?? 0) + part.amount)
  return [...by].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

export async function loadFinancePanel(orgId: string, asked: string | null, now: Date = new Date()): Promise<FinancePanel> {
  const org: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const { today } = organizationToday(org?.settings, now)
  await markOverdue(orgId, today)
  const soon = new Date(today.getTime() + SOON_DAYS * DAY_MS)

  const [standing, desk, bank, vatOn, late, pay, agree, funds, eqaime, unseen, monthly, recurring, anyInvoice, anyBill, anyOrder, held, onlyThere, toTake] = await Promise.all([
    loadToday(orgId, today),
    loadCashNow(orgId, org?.settings, (at) => organizationToday(org?.settings, at).today),
    loadBank(orgId, "todo", null),
    vatEnabled(orgId),
    prisma.invoice.findMany({
      where: { ...openInvoicesWhere(orgId), dueDate: { lt: today }, balanceDue: { gt: 0 } },
      select: { balanceDue: true, currency: true, companyId: true, contactId: true, recipientName: true, company: { select: { name: true } }, contact: { select: { fullName: true } } },
    }),
    prisma.bill.findMany({ where: { ...openBillsWhere(orgId), dueDate: { lte: soon }, balanceDue: { gt: 0 } }, select: { id: true, vendorName: true, balanceDue: true, currency: true, dueDate: true } }),
    loadAsked(orgId, now),
    prisma.fund.findMany({ where: { organizationId: orgId, isActive: true }, select: { currentBalance: true, currency: true } }),
    prisma.eQaimeInvoice.aggregate({ where: { organizationId: orgId }, _count: { _all: true }, _max: { portalSyncedAt: true } }),
    loadUnseenEQaime(orgId, today),
    prisma.monthlyBill.count({ where: { organizationId: orgId, isActive: true } }),
    prisma.recurringInvoice.count({ where: { organizationId: orgId } }),
    prisma.invoice.findFirst({ where: { organizationId: orgId }, select: { id: true } }),
    prisma.bill.findFirst({ where: { organizationId: orgId }, select: { id: true } }),
    prisma.paymentOrder.findFirst({ where: { organizationId: orgId }, select: { id: true } }),
    billsInBooks(orgId),
    debtsOnlyInBooks(orgId),
    paymentsBooksWaitFor(orgId),
  ])
  const taken: { paymentDate: Date; amount: unknown; currency: string; invoice: { recipientName: string | null; company: { name: string } | null } }[] = toTake.size > 0
    ? await prisma.invoicePayment.findMany({ where: { organizationId: orgId, id: { in: [...toTake.keys()] } }, orderBy: { paymentDate: "asc" }, select: { paymentDate: true, amount: true, currency: true, invoice: { select: { recipientName: true, company: { select: { name: true } } } } } }) : []
  const vat = vatOn ? await loadVat(orgId, {}, now) : null

  const inDesk = (currency: string) => (desk?.currency === currency ? desk.amount : null)
  const figures = standing.figures.map((one): PanelFigures => {
    const inBank = one.cash?.amount ?? null
    const inHand = inDesk(one.currency)
    return {
      currency: one.currency, cash: inBank === null && inHand === null ? null : cents((inBank ?? 0) + (inHand ?? 0)),
      owed: { total: one.receivables.total, late: one.receivables.overdueTotal }, owe: { total: one.payables.total, late: one.payables.overdueTotal },
    }
  })
  // A desk in a currency nothing else is in stands on its own.
  if (desk && !figures.some((one) => one.currency === desk.currency)) figures.push({ currency: desk.currency, cash: desk.amount, owed: { total: 0, late: 0 }, owe: { total: 0, late: 0 } })
  const own = figures.find((one) => one.currency === asked?.toUpperCase()) ?? figures.find((one) => one.currency === standing.own) ?? figures[0]
  const cash = standing.figures.find((one) => one.currency === own.currency)?.cash ?? null

  type Late = { balanceDue: unknown; currency: string; companyId: string | null; contactId: string | null; recipientName: string | null; company: { name: string } | null; contact: { fullName: string } | null }
  type Pay = { id: string; vendorName: string; balanceDue: unknown; currency: string; dueDate: Date | null }
  const lateParts = (late as Late[]).map((row) => ({ key: row.companyId ?? row.contactId ?? row.recipientName ?? "", who: row.company?.name ?? row.contact?.fullName ?? row.recipientName, amount: decimalToNumber(row.balanceDue), currency: row.currency.toUpperCase() }))
  const payParts = (pay as Pay[]).map((row) => ({ who: row.vendorName, amount: stillOwed(decimalToNumber(row.balanceDue), held.get(row.id)), currency: row.currency.toUpperCase(), late: row.dueDate! < today })).filter((row) => row.amount > 0)
  // Those past their day are what is said; with none of them — what is due this week.
  const pressing = payParts.some((row) => row.late) ? payParts.filter((row) => row.late) : payParts
  const waiting = bank.accounts.reduce((total: number, account: { waiting: number }) => total + account.waiting, 0)
  const question = vat?.month && vat.month.state !== "sent" && vat.month.state !== "running" && vat.month.questions.length > 0 ? vat.month : null

  const todo: TodoItem[] = []
  if (waiting > 0) todo.push({ kind: "bank", count: waiting, sure: bank.lines.filter((line: { sure: boolean }) => line.sure).length })
  if (lateParts.length > 0) todo.push({ kind: "late", count: new Set(lateParts.map((row) => row.key)).size, sums: sumsOf(lateParts), top: largest(lateParts) })
  if (payParts.length > 0) todo.push({ kind: "pay", count: payParts.length, late: payParts.filter((row) => row.late).length, sums: sumsOf(pressing), top: largest(pressing) })
  if (agree.length > 0) todo.push({ kind: "agree", count: agree.length, sums: sumsOf(agree.map((row) => ({ who: row.party, ...row }))), top: agree[0].party })
  if (taken.length > 0) todo.push({ kind: "take", count: taken.length, year: day(taken[0].paymentDate).slice(0, 4), sums: sumsOf(taken.map((row) => ({ who: null, amount: decimalToNumber(row.amount), currency: row.currency.toUpperCase() }))), top: largest(taken.map((row) => ({ who: row.invoice.company?.name ?? row.invoice.recipientName, amount: decimalToNumber(row.amount), currency: row.currency }))) })
  if (question) todo.push({ kind: "vat", count: question.questions.length, month: question.month, days: Math.round((Date.parse(question.due) - today.getTime()) / DAY_MS) })

  const setAside = cents((funds as { currentBalance: unknown; currency: string }[]).filter((fund) => fund.currency.toUpperCase() === own.currency).reduce((sum, fund) => sum + decimalToNumber(fund.currentBalance), 0))

  const open = (side: "receivables" | "payables") => standing.figures.reduce((total, one) => total + one[side].aging.reduce((sum, bucket) => sum + bucket.count, 0), 0)
  return {
    today: day(today), currency: own.currency, figures: own, others: figures.filter((one) => one !== own && (one.cash !== null || one.owed.total > 0 || one.owe.total > 0)),
    free: own.cash === null || setAside <= 0 ? null : { setAside, left: cents(own.cash - setAside) },
    statement: { on: cash?.on ? day(cash.on) : null, unknown: cash?.unknown.length ?? 0, desk: inDesk(own.currency) !== null },
    todo,
    books: onlyThere && { waiting: bank.books?.waiting ?? 0, owe: onlyThere.owe, owed: onlyThere.owed },
    tiles: {
      receivables: { open: open("receivables") },
      recurring: { count: recurring },
      payables: { open: open("payables") },
      monthly: { count: monthly },
      bank: { accounts: bank.accounts.length, desk: desk !== null },
      funds: { count: funds.length, sums: sumsOf((funds as { currentBalance: unknown; currency: string }[]).map((fund) => ({ who: null, amount: decimalToNumber(fund.currentBalance), currency: fund.currency.toUpperCase() }))) },
      eqaime: { count: eqaime._count._all, unchecked: unseen.length, readAt: eqaime._max.portalSyncedAt?.toISOString() ?? null },
      vat: vat ? {
        month: vat.month?.month ?? null, sum: vat.month ? vat.month.lines["326"].vat - vat.month.lines["327"].vat : 0, state: vat.month?.state ?? null,
        questions: vat.month?.questions.length ?? 0, due: vat.month?.due ?? null, setUp: !!vat.profile,
      } : null,
    },
    empty: !anyInvoice && !anyBill && !anyOrder && bank.accounts.length === 0 && !desk && eqaime._count._all === 0,
  }
}
