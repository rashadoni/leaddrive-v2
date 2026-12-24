"use client"

/**
 * «Analysis» of the e-qaimə tab: the two sums against the same days before, twelve months, from whom and to whom, which
 * goods, and whose prices moved. Every figure is the server's (src/lib/finance/e-qaime-analysis.ts); nothing is counted here.
 */
import { useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowDownRight, ArrowUpRight, Loader2 } from "lucide-react"
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { Button } from "@/components/ui/button"
import { ANALYSIS_PERIODS, type AnalysisPeriod, type PartyFigures, type ProductFigures, type SideFigures } from "@/lib/finance/e-qaime-analysis"
import { useEQaimeAnalysis } from "@/lib/finance/hooks"
import { formatDate } from "@/lib/format-date"

type Money = (value: string | number) => string
const PERIOD_WORD: Record<AnalysisPeriod, string> = { thisMonth: "periodThisMonth", lastMonth: "periodLastMonth", quarter: "periodQuarter", year: "periodYear" }
const CARD = "rounded-xl border border-border bg-card shadow-sm"

/** More is neither good nor bad for a sum: the arrow only says which way. */
function Change({ value }: { value: number | null }) {
  const t = useTranslations("finance.eqaime.analysis")
  if (value === null) return <span className="text-xs text-muted-foreground">{t("noBefore")}</span>
  const Icon = value < 0 ? ArrowDownRight : ArrowUpRight
  return <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-xs font-medium tabular-nums">{value !== 0 && <Icon className="h-3.5 w-3.5" aria-hidden />}{value > 0 ? "+" : ""}{value}%</span>
}

export function EQaimeAnalysisView({ own, money }: { own: string; money: Money }) {
  const t = useTranslations("finance.eqaime.analysis")
  const te = useTranslations("finance.eqaime")
  const locale = useLocale()
  const [period, setPeriod] = useState<AnalysisPeriod>("thisMonth")
  const { data, isError } = useEQaimeAnalysis(period, own)
  const day = (iso: string) => formatDate(iso, locale, { day: "2-digit", month: "2-digit", year: "numeric" })

  const periods = (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex flex-wrap gap-1">
        {ANALYSIS_PERIODS.map((one) => (
          <Button key={one} type="button" size="sm" aria-pressed={one === period} variant={one === period ? "selected" : "outline"} onClick={() => setPeriod(one)}>{te(PERIOD_WORD[one])}</Button>
        ))}
      </div>
      {data && <span className="text-xs text-muted-foreground">{t("compared", { from: day(data.range.from), to: day(data.range.to), from2: day(data.previous.from), to2: day(data.previous.to) })}</span>}
    </div>
  )
  if (isError) return <div className="space-y-4">{periods}<div className={`${CARD} py-12 text-center text-sm text-red-600`}>{te("loadError")}</div></div>
  if (!data) return <div className="space-y-4">{periods}<div className={`${CARD} flex justify-center py-12`}><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div></div>

  const side = (name: "bought" | "sold", figures: SideFigures) => (
    <div className={`${CARD} p-4`} data-testid={`analysis-${name}`}>
      <p className="text-xs font-semibold text-muted-foreground">{t(name)}</p>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-3 text-2xl font-bold tabular-nums tracking-tight">{money(figures.net)} ₼ <Change value={figures.change} /></p>
      <p className="mt-1 text-xs text-muted-foreground">{t("sideNote", { count: figures.count, vat: `${money(figures.vat)} ₼`, before: `${money(figures.before)} ₼` })}</p>
    </div>
  )
  const nothing = data.bought.count + data.sold.count === 0

  return (
    <div className="space-y-4" data-testid="eqaime-analysis">
      {periods}
      <div className="grid gap-4 sm:grid-cols-2">{side("bought", data.bought)}{side("sold", data.sold)}</div>

      <Block title={t("months")}>
        <div className="h-64 px-2 pb-3">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.months.map((one) => ({ ...one, name: `${one.month.slice(5)}.${one.month.slice(2, 4)}` }))}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
              <XAxis dataKey="name" tickLine={false} axisLine={false} fontSize={11} />
              <YAxis tickLine={false} axisLine={false} fontSize={11} width={70} tickFormatter={(value: number) => money(value).replace(/[.,]\d\d$/, "")} />
              <Tooltip formatter={(value) => `${money(Number(value))} ₼`} contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="bought" name={t("bought")} fill="#d97706" radius={[3, 3, 0, 0]} />
              <Bar dataKey="sold" name={t("sold")} fill="#0d9488" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Block>

      {nothing ? <div className={`${CARD} py-10 text-center text-sm text-muted-foreground`}>{te("empty")}</div> : (
        <>
          <Block title={t("prices")} note={t("pricesNote")}>
            {data.prices.length === 0 ? <Empty text={t("pricesNone")} /> : (
              <ul className="divide-y">
                {data.prices.map((one) => (
                  <li key={`${one.supplierVoen ?? one.supplier}|${one.product}|${one.unit}`} className="grid gap-x-4 gap-y-1 px-4 py-2.5 text-sm sm:grid-cols-[minmax(0,1fr)_auto_7rem] sm:items-center" data-testid="price-change">
                    <div className="min-w-0"><p className="break-words font-medium">{one.product}</p><p className="text-xs text-muted-foreground">{one.supplier}</p></div>
                    <div className="tabular-nums sm:text-right">
                      <p>{price(one.before, locale)} → <b>{price(one.now, locale)} ₼</b>{one.unit && <span className="text-muted-foreground"> / {one.unit}</span>}</p>
                      <p className="text-xs text-muted-foreground">{day(one.beforeDay)} → {day(one.nowDay)}</p>
                    </div>
                    <div className={`tabular-nums sm:text-right ${one.change > 0 ? "text-red-700 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}>
                      <p className="font-semibold">{one.change > 0 ? "+" : ""}{one.change}%</p>
                      <p className="text-xs">{t(one.extra >= 0 ? "paidMore" : "paidLess", { sum: `${money(Math.abs(one.extra))} ₼` })}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Block>
          <div className="grid gap-4 lg:grid-cols-2">
            <Block title={t("suppliers")} note={t("ofAll", { shown: data.suppliers.length, all: data.supplierCount })}><Parties rows={data.suppliers} money={money} /></Block>
            <Block title={t("customers")} note={t("ofAll", { shown: data.customers.length, all: data.customerCount })}><Parties rows={data.customers} money={money} /></Block>
            <Block title={t("boughtProducts")}><Products rows={data.boughtProducts} money={money} locale={locale} /></Block>
            <Block title={t("soldProducts")}><Products rows={data.soldProducts} money={money} locale={locale} /></Block>
          </div>
        </>
      )}
      <p className="text-xs text-muted-foreground">{t("basis")}{data.leftOut > 0 && ` ${t("leftOut", { count: data.leftOut })}`}{data.capped && ` ${t("capped")}`}</p>
    </div>
  )
}

/** A unit price keeps up to four decimals: 0,2227 is not 0,22. */
const price = (value: number, locale: string) => new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(value)

function Block({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className={`${CARD} min-w-0`}>
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 pb-2 pt-3"><h3 className="text-sm font-semibold">{title}</h3>{note && <span className="text-xs text-muted-foreground">{note}</span>}</header>
      {children}
    </section>
  )
}
const Empty = ({ text }: { text: string }) => <p className="px-4 pb-4 text-sm text-muted-foreground">{text}</p>

function Share({ value }: { value: number }) {
  return <span className="mt-1 block h-1 w-full rounded-full bg-muted" aria-hidden><span className="block h-1 rounded-full bg-primary/60" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></span>
}

function Parties({ rows, money }: { rows: PartyFigures[]; money: Money }) {
  const t = useTranslations("finance.eqaime.analysis")
  const te = useTranslations("finance.eqaime")
  if (rows.length === 0) return <Empty text={te("empty")} />
  return (
    <ul className="divide-y">
      {rows.map((row) => (
        <li key={row.voen ?? row.name} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 px-4 py-2.5 text-sm">
          <div className="min-w-0"><p className="break-words font-medium">{row.name}</p><p className="text-xs text-muted-foreground">{t("invoicesShare", { count: row.count, share: row.share })}</p></div>
          <div className="text-right"><p className="whitespace-nowrap font-semibold tabular-nums">{money(row.net)} ₼</p><Change value={row.change} /></div>
          <div className="col-span-2"><Share value={row.share} /></div>
        </li>
      ))}
    </ul>
  )
}

function Products({ rows, money, locale }: { rows: ProductFigures[]; money: Money; locale: string }) {
  const te = useTranslations("finance.eqaime")
  if (rows.length === 0) return <Empty text={te("empty")} />
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 })
  return (
    <ul className="divide-y">
      {rows.map((row) => (
        <li key={`${row.name}|${row.unit}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 px-4 py-2.5 text-sm">
          <div className="min-w-0"><p className="break-words font-medium">{row.name}</p><p className="text-xs text-muted-foreground">{number.format(row.quantity)} {row.unit}</p></div>
          <div className="text-right"><p className="whitespace-nowrap font-semibold tabular-nums">{money(row.net)} ₼</p><p className="text-xs tabular-nums text-muted-foreground">{row.share}%</p></div>
          <div className="col-span-2"><Share value={row.share} /></div>
        </li>
      ))}
    </ul>
  )
}
