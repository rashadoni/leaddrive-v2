"use client"

import { useState } from "react"
import { useTranslations, useLocale } from "next-intl"
import { formatDate } from "@/lib/format-date"
import { useFinanceDashboard } from "@/lib/finance/hooks"
import { CurrencySwitch, fmt, money, useAgingLabel } from "./finance-shared"
import { FinanceKpiCard } from "./finance-kpi-card"
import { FinanceAlerts } from "./finance-alerts"
import type { FinanceDashboardData } from "@/lib/finance/types"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  TrendingUp, TrendingDown, DollarSign, FileText,
  CreditCard, Info, Landmark,
} from "lucide-react"
import {
  ResponsiveContainer, ComposedChart, Line, Bar, XAxis, YAxis,
  CartesianGrid, Tooltip, PieChart, Pie, Cell, BarChart,
} from "recharts"

export function FinanceDashboard() {
  const t = useTranslations("finance.dash")
  const tb = useTranslations("finance.bank")
  const agingLabel = useAgingLabel()
  const locale = useLocale()
  const [asked, setAsked] = useState<string | null>(null)
  const [year, setYear] = useState(new Date().getFullYear())
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const hasCustomRange = !!dateFrom && !!dateTo

  const { data, isLoading, error } = useFinanceDashboard(
    year,
    hasCustomRange ? { dateFrom, dateTo } : undefined,
    asked,
  )

  const clearRange = () => { setDateFrom(""); setDateTo("") }

  if (isLoading) return <DashboardSkeleton />
  if (error) return <div className="p-8 text-center text-red-500">{t("error")}: {(error as Error).message}</div>
  if (!data) return <div className="p-8 text-center text-muted-foreground">{t("noData")}</div>

  const { kpis, currency, currencies, undated, cash, trend, expenseBreakdown, arAging, alerts } = data
  const displayYear = data.year ?? year
  const arAgingData = arAging.map((b) => ({ ...b, label: agingLabel(b.label) }))
  const trendData = trend.map((m) => ({
    ...m,
    label: formatDate(new Date(Date.UTC(m.year, m.month - 1, 1)), locale, { month: "short", timeZone: "UTC" }),
  }))
  const hasPlan = trend.some((m) => m.plan !== null)
  const trendNames: Record<string, string> = { received: t("received"), paid: t("paidOut"), net: t("difference"), plan: t("salesPlan") }
  // Localise the generic "Other" overflow bucket; real category names are left untouched.
  const expenseBreakdownData = expenseBreakdown.map((e) => ({
    ...e,
    // A bank line named by a person carries its word as `bank:<what>` (lib/finance/bank-statement).
    category: e.isOther ? t("expenseOther") : e.category.startsWith("bank:") ? tb(`categories.${e.category.slice(5)}`) : e.category,
  }))

  return (
    <div className="space-y-6">
      {/* Year selector + date range */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-lg font-bold">{t("title")}</h2>
          <p className="text-sm text-muted-foreground">
            {hasCustomRange
              ? `${dateFrom} – ${dateTo}`
              : t("subtitle", { year: displayYear })}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <CurrencySwitch currencies={currencies} value={currency} onChange={setAsked} />
          <select
            value={year}
            onChange={(e) => { setYear(Number(e.target.value)); clearRange() }}
            disabled={hasCustomRange}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm disabled:opacity-50"
          >
            {[year - 1, year, year + 1].map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
          <span className="text-xs text-muted-foreground">{t("dateRangeOr")}</span>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          />
          <span className="text-xs text-muted-foreground">–</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            min={dateFrom || undefined}
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          />
          {hasCustomRange && (
            <button
              onClick={clearRange}
              className="h-9 px-3 rounded-md border border-input text-sm hover:bg-muted transition-colors"
            >
              {t("clearRange")}
            </button>
          )}
          <a
            href={`/api/finance/dashboard/export?${hasCustomRange ? `dateFrom=${dateFrom}&dateTo=${dateTo}` : `year=${displayYear}`}`}
            download
            className="h-9 px-3 rounded-md border border-input text-sm hover:bg-muted transition-colors flex items-center gap-1.5"
            title={t("exportExcel")}
          >
            ↓ {t("exportExcel")}
          </a>
        </div>
      </div>

      {/* Alerts */}
      <FinanceAlerts alerts={alerts} />

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
        <FinanceKpiCard
          title={t("received")}
          value={kpis.received.fact}
          currency={currency}
          plan={kpis.received.plan}
          planLabel={t("salesPlan")}
          variancePct={kpis.received.variancePct}
          sub={t("receivedSub")}
          icon={<TrendingUp className="w-5 h-5" />}
          color="#22c55e"
        />
        <FinanceKpiCard
          title={t("paidOut")}
          value={kpis.paid.fact}
          currency={currency}
          sub={t("paidOutSub")}
          icon={<TrendingDown className="w-5 h-5" />}
          color="#ef4444"
        />
        <FinanceKpiCard
          title={t("difference")}
          value={kpis.net.fact}
          currency={currency}
          sub={t("differenceSub")}
          icon={<DollarSign className="w-5 h-5" />}
          color={kpis.net.fact >= 0 ? "#22c55e" : "#ef4444"}
        />
        <FinanceKpiCard
          title={t("arTotal")}
          value={kpis.arTotal.amount}
          currency={currency}
          sub={kpis.arTotal.overdueCount > 0 ? `${kpis.arTotal.overdueCount} ${t("overdue")}` : undefined}
          icon={<FileText className="w-5 h-5" />}
          color="#f59e0b"
        />
        <FinanceKpiCard
          title={t("apTotal")}
          value={kpis.apTotal.amount}
          currency={currency}
          sub={kpis.apTotal.overdueCount > 0 ? `${kpis.apTotal.overdueCount} ${t("overdue")}` : undefined}
          icon={<CreditCard className="w-5 h-5" />}
          color="#8b5cf6"
        />
      </div>

      {/* Money on the accounts: what the bank's latest statement said, or how to let the CRM know it */}
      <CashLine cash={cash} currency={currency} />

      {/* Money nobody wrote the day of: said, not hidden in a month it may not belong to */}
      {(undated.received.count > 0 || undated.paid.count > 0) && (
        <div className="space-y-1 text-sm text-muted-foreground" data-testid="undated-money">
          {undated.received.count > 0 && (
            <p className="flex items-start gap-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{t("undatedReceived", { count: undated.received.count, amount: money(undated.received.amount, currency) })}</span>
            </p>
          )}
          {undated.paid.count > 0 && (
            <p className="flex items-start gap-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{t("undatedPaid", { count: undated.paid.count, amount: money(undated.paid.amount, currency) })}</span>
            </p>
          )}
        </div>
      )}

      {/* Money by month + what it went on */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Money by month */}
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">{t("trendTitle")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={280}>
              <ComposedChart data={trendData}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => v >= 1000 ? `${(v / 1000).toFixed(0)}K` : v} />
                <Tooltip
                  formatter={((value: number, name: string) => [money(value, currency), trendNames[name] ?? name]) as any}
                  labelFormatter={(label) => hasCustomRange ? `${label} (${dateFrom?.slice(0, 7)} – ${dateTo?.slice(0, 7)})` : `${label} ${displayYear}`}
                />
                <Bar dataKey="received" fill="#22c55e" opacity={0.8} radius={[4, 4, 0, 0]} name="received" />
                <Bar dataKey="paid" fill="#ef4444" opacity={0.8} radius={[4, 4, 0, 0]} name="paid" />
                <Line type="monotone" dataKey="net" stroke="#3b82f6" strokeWidth={2} dot={false} name="net" />
                {hasPlan && <Line type="monotone" dataKey="plan" stroke="#94a3b8" strokeWidth={2} strokeDasharray="6 4" dot={false} connectNulls name="plan" />}
              </ComposedChart>
            </ResponsiveContainer>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <LegendItem color="#22c55e" label={t("received")} />
              <LegendItem color="#ef4444" label={t("paidOut")} />
              <LegendItem color="#3b82f6" label={t("difference")} />
              {hasPlan && <LegendItem color="#94a3b8" label={t("salesPlan")} />}
            </div>
          </CardContent>
        </Card>

        {/* Expense Breakdown Pie */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">{t("expenseTitle")}</CardTitle>
          </CardHeader>
          <CardContent>
            {expenseBreakdownData.length > 0 ? (
              <>
                <ResponsiveContainer width="100%" height={200}>
                  <PieChart>
                    <Pie
                      data={expenseBreakdownData}
                      cx="50%"
                      cy="50%"
                      innerRadius={50}
                      outerRadius={80}
                      paddingAngle={2}
                      dataKey="amount"
                    >
                      {expenseBreakdownData.map((entry, i) => (
                        <Cell key={i} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip formatter={((value: number) => money(value, currency)) as any} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="space-y-1 mt-2">
                  {expenseBreakdownData.map((item) => (
                    <div key={item.category} className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-1.5">
                        <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                        <span className="truncate max-w-[120px]">{item.category}</span>
                      </div>
                      <span className="font-medium tabular-nums">{item.pct}%</span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="h-[200px] flex items-center justify-center text-sm text-muted-foreground">{t("noExpenseData")}</div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Charts Row 2: A/R Aging */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">{t("agingTitle")}</CardTitle>
          </CardHeader>
          <CardContent>
            {arAgingData.some((b) => b.amount > 0) ? (
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={arAgingData} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                  <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={(v) => fmt(v)} />
                  <YAxis type="category" dataKey="label" tick={{ fontSize: 11 }} width={96} />
                  <Tooltip formatter={((value: number) => money(value, currency)) as any} />
                  <Bar dataKey="amount" radius={[0, 4, 4, 0]}>
                    {arAgingData.map((_, i) => (
                      <Cell key={i} fill={["#3b82f6", "#22c55e", "#f59e0b", "#f97316", "#ef4444"][i % 5]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-[220px] flex items-center justify-center text-sm text-muted-foreground">{t("noAgingData")}</div>
            )}
          </CardContent>
        </Card>

        {/* Quick Stats Card */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">{t("summaryTitle")}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {kpis.received.plan !== null && <SummaryRow label={t("salesPlan")} value={kpis.received.plan} currency={currency} color="#94a3b8" />}
              <SummaryRow label={t("received")} value={kpis.received.fact} currency={currency} color="#16a34a" />
              <SummaryRow label={t("paidOut")} value={kpis.paid.fact} currency={currency} color="#ef4444" />
              <SummaryRow label={t("difference")} value={kpis.net.fact} currency={currency} color={kpis.net.fact >= 0 ? "#22c55e" : "#ef4444"} bold />
              <div className="border-t pt-2" />
              <SummaryRow label={t("arLabel")} value={kpis.arTotal.amount} currency={currency} color="#f59e0b" />
              <SummaryRow label={t("apLabel")} value={kpis.apTotal.amount} currency={currency} color="#8b5cf6" />
              <SummaryRow label={t("netPosition")} value={kpis.arTotal.amount - kpis.apTotal.amount} currency={currency} color="#3b82f6" bold />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} />
      {label}
    </span>
  )
}

/** One line under the cards: the money on the accounts, by the banks' statements. Never a guess. */
function CashLine({ cash, currency }: { cash: FinanceDashboardData["cash"]; currency: string }) {
  const t = useTranslations("finance.dash")
  const locale = useLocale()
  const toBank = <a href="/finance?tab=bank" className="font-medium text-primary hover:underline">{t("cashOpenBank")}</a>
  if (!cash || cash.amount === null) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted-foreground" data-testid="cash-line">
        <Landmark className="h-4 w-4 shrink-0" />
        <span>{t("cashUnknown")}</span>
        {toBank}
      </p>
    )
  }
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border bg-card px-3 py-2 text-sm" data-testid="cash-line">
      <Landmark className="h-4 w-4 shrink-0 text-primary" />
      <span className="font-medium">{t("cashOnAccounts")}</span>
      <span className="text-base font-semibold tabular-nums">{money(cash.amount, currency)}</span>
      {cash.on && <span className="text-muted-foreground">{t("cashOn", { day: formatDate(cash.on, locale, { timeZone: "UTC" }) })}</span>}
      {cash.accounts.length > 1 && <span className="text-muted-foreground">· {cash.accounts.map((row) => `${row.account} ${money(row.amount, currency)}`).join(" · ")}</span>}
      {cash.unknown.length > 0 && <span className="text-amber-700 dark:text-amber-400">· {t("cashMissing", { accounts: cash.unknown.join(", ") })}</span>}
      {toBank}
    </p>
  )
}

function SummaryRow({ label, value, currency, color, bold }: { label: string; value: number; currency: string; color: string; bold?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className={`text-xs ${bold ? "font-semibold" : "text-muted-foreground"}`}>{label}</span>
      <span className={`text-sm tabular-nums ${bold ? "font-bold" : "font-medium"}`} style={{ color }}>{money(value, currency)}</span>
    </div>
  )
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <div className="flex justify-between">
        <div className="h-8 w-48" />
        <div className="h-8 w-24" />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="h-[100px] rounded-xl" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="h-[340px] lg:col-span-2 rounded-xl" />
        <div className="h-[340px] rounded-xl" />
      </div>
    </div>
  )
}
