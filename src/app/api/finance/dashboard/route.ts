import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { getCurrencySymbol } from "@/lib/constants"
import { parseOverviewRange } from "@/lib/finance/date-range"
import { markOverdue } from "@/lib/finance/mark-overdue"
import { cents, chooseCurrency } from "@/lib/finance/open-items"
import type { OverviewFigures } from "@/lib/finance/overview"
import { loadFinanceOverview } from "@/lib/finance/overview-store"
import { organizationToday } from "@/lib/finance/today"
import type { FinanceAlert, FinanceDashboardData } from "@/lib/finance/types"

const EXPENSE_COLORS = ["#ef4444", "#f59e0b", "#3b82f6", "#8b5cf6", "#ec4899", "#14b8a6"]
const OTHER_COLOR = "#94a3b8"

/** GET — the overview in one currency (`?currency=`; else the organization's own). What is counted: lib/finance/overview. */
export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  const range = parseOverviewRange(req)
  if (range.errorResponse) return range.errorResponse

  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const now = new Date()
  await markOverdue(orgId, organizationToday(org?.settings, now).today)

  const { currencies, figures } = await loadFinanceOverview(orgId, range, now)
  const currency = chooseCurrency(req.nextUrl.searchParams.get("currency"), currencies)
  const shown = figures.find((one) => one.currency === currency) ?? figures[0]
  const variance = shown.plan === null ? null : cents(shown.received - shown.plan)

  const data: FinanceDashboardData = {
    currency,
    currencies,
    kpis: {
      received: { plan: shown.plan, fact: shown.received, variance, variancePct: shown.plan && variance !== null ? Math.round((variance / shown.plan) * 100) : null },
      paid: { fact: shown.paid },
      net: { fact: shown.net },
      arTotal: { amount: shown.receivables.total, overdueAmount: shown.receivables.overdueTotal, overdueCount: shown.receivables.overdueCount },
      apTotal: { amount: shown.payables.total, overdueAmount: shown.payables.overdueTotal, overdueCount: shown.payables.overdueCount },
    },
    undated: shown.undated,
    cash: shown.cash && {
      amount: shown.cash.amount,
      on: shown.cash.on?.toISOString().slice(0, 10) ?? null,
      accounts: shown.cash.accounts.map((row) => ({ account: row.account, amount: row.amount, on: row.on?.toISOString().slice(0, 10) ?? null })),
      unknown: shown.cash.unknown,
    },
    trend: shown.months,
    expenseBreakdown: breakdownOf(shown),
    arAging: shown.receivables.aging,
    alerts: alertsOf(figures),
    year: range.year,
    dateFrom: req.nextUrl.searchParams.get("dateFrom"),
    dateTo: req.nextUrl.searchParams.get("dateTo"),
  }
  return NextResponse.json({ data })
})

/** The six largest, and the rest as one slice the screen names in the reader's language. */
function breakdownOf({ categories, paid }: OverviewFigures) {
  const pct = (amount: number) => (paid > 0 ? Math.round((amount / paid) * 100) : 0)
  const named = categories.filter((row) => row.category !== null).slice(0, EXPENSE_COLORS.length)
  const other = cents(paid - named.reduce((total, row) => total + row.amount, 0))
  return [
    ...named.map((row, i) => ({ category: row.category ?? "", amount: row.amount, pct: pct(row.amount), color: EXPENSE_COLORS[i], isOther: false })),
    ...(other > 0 ? [{ category: "Other", amount: other, pct: pct(other), color: OTHER_COLOR, isOther: true }] : []),
  ]
}

/** What is late in every currency, whichever one the screen shows: «1 500 ₼ + 200 $». */
function alertsOf(figures: readonly OverviewFigures[]): FinanceAlert[] {
  const late = (side: "receivables" | "payables") => {
    const rows = figures.filter((one) => one[side].overdueCount > 0)
    return {
      count: rows.reduce((total, one) => total + one[side].overdueCount, 0),
      amount: rows.map((one) => `${one[side].overdueTotal.toLocaleString(undefined, { maximumFractionDigits: 0 })} ${getCurrencySymbol(one.currency)}`).join(" + "),
    }
  }
  const alerts: FinanceAlert[] = []
  const invoices = late("receivables")
  if (invoices.count > 0) {
    alerts.push({
      id: "ar-overdue", type: "overdue_invoice", severity: invoices.count > 5 ? "critical" : "warning",
      message: `${invoices.count} overdue invoice(s) — ${invoices.amount}`, messageKey: "alertMsg.overdueInvoices", params: invoices,
      link: "/finance?tab=receivables",
    })
  }
  const bills = late("payables")
  if (bills.count > 0) {
    alerts.push({
      id: "ap-overdue", type: "upcoming_payment", severity: "warning",
      message: `${bills.count} overdue payment(s) — ${bills.amount}`, messageKey: "alertMsg.overduePayments", params: bills,
      link: "/finance?tab=payables",
    })
  }
  return alerts
}
