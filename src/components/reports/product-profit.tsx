"use client"

/**
 * «Məhsul üzrə qazanc» (owner 2026-12-27, docs/mockups/owner-money — «Давай, строй»): which goods earn and which are sold at
 * a loss. The figures are the books' own (api/v1/accounting/product-profit); here they are only shown and sorted.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { CircleHelp, Download } from "lucide-react"
import { HelpButton } from "@/components/help/help-button"
import { HERO, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { dayText, sumText } from "@/lib/finance/forecast/letter-text"
import { marginOf, perPiece, priceToKeep, PROFIT_PERIODS, worstSeller, type ProductProfit, type ProfitReport } from "@/lib/reports/product-profit"
import { cn } from "@/lib/utils"

const API = "/api/v1/accounting/product-profit"
const ORDERS = ["profit", "losing", "sold"] as const
type Order = (typeof ORDERS)[number]
/** So many rows at once; the rest open by a press. */
const PAGE = 50

export function ProductProfitPage() {
  const t = useTranslations("productProfit")
  const locale = useLocale()
  const asked = useSearchParams()?.get("period")
  const period = PROFIT_PERIODS.find((one) => one === asked) ?? "month"
  const [report, setReport] = useState<ProfitReport | null>(null)
  const [failed, setFailed] = useState<"closed" | "failed" | null>(null)
  const [order, setOrder] = useState<Order>("profit")
  const [open, setOpen] = useState<string | null>(null)
  const [shown, setShown] = useState(PAGE)
  const [guide, setGuide] = useState(false)

  const latest = useRef(0)
  const read = useCallback(async () => {
    const mine = ++latest.current
    try {
      const response = await fetch(`${API}?period=${period}`)
      if (mine !== latest.current) return
      if (!response.ok) { setFailed(response.status === 403 ? "closed" : "failed"); return }
      const next = (await response.json()).data.report as ProfitReport
      if (mine === latest.current) { setReport(next); setFailed(null); setOpen(null); setShown(PAGE); setOrder("profit") }
    } catch { if (mine === latest.current) setFailed("failed") }
  }, [period])
  useEffect(() => { void read() }, [read])

  const money = (amount: number) => sumText(amount, report?.currency ?? "AZN", locale)
  const count = (value: number) => value.toLocaleString(locale === "en" ? "en-US" : "ru-RU", { maximumFractionDigits: 3 })
  const day = (value: string) => dayText(value, locale)
  const worst = report && worstSeller(report)
  const margin = report ? marginOf(report) : null
  const rows = !report ? [] : order === "losing" ? report.items.filter((one) => one.profit < 0).reverse() : order === "sold" ? [...report.items].sort((a, b) => b.revenue - a.revenue) : report.items
  const widest = Math.max(1, ...(report?.items ?? []).map((one) => Math.abs(one.profit)))
  const strong = (text: React.ReactNode) => <b className="whitespace-nowrap font-semibold">{text}</b>

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @container" data-testid="product-profit">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto flex items-center gap-2 text-2xl font-bold tracking-tight @max-[720px]:basis-full">{t("title")}<HelpButton slug="product-profit" variant="label" /></h1>
        <Button variant="ghost" className="h-11 !rounded-xl text-[15px]" aria-expanded={guide} data-testid="profit-guide" onClick={() => setGuide(!guide)}><CircleHelp aria-hidden />{t("guide.name")}</Button>
        {report && report.items.length + report.unknown.length > 0 && <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px]"><a href={`${API}/export?period=${period}&lang=${locale}`} download data-testid="profit-excel"><Download aria-hidden />Excel</a></Button>}
      </header>
      {guide && <section className={cn(PANEL, "grid gap-x-8 gap-y-3 p-5 @[760px]:grid-cols-3")}>{["sum", "rent", "unknown"].map((step) => <p key={step} className="text-[15px]"><b className="block font-semibold">{t(`guide.${step}`)}</b><span className="text-muted-foreground">{t(`guide.${step}Text`)}</span></p>)}</section>}

      <div role="group" aria-label={t("period.name")} className="flex flex-wrap gap-2">{PROFIT_PERIODS.map((one) => (
        <button key={one} type="button" data-crm-color-role="toggle" data-testid={`period-${one}`} aria-pressed={period === one} onClick={() => window.history.pushState(null, "", one === "month" ? "/reports/products" : `/reports/products?period=${one}`)} className={cn("min-h-10 rounded-[11px] border px-4 text-[14.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", period === one ? "border-[#b23c05] bg-[#fff1e6] text-[#8f3004] dark:bg-white/15 dark:text-[#ffd9c2]" : "bg-card text-muted-foreground hover:text-foreground")}>{t(`period.${one}`)}</button>
      ))}</div>

      {failed && <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t(failed)}{failed === "failed" && <Button variant="outline" size="sm" onClick={() => void read()}>{t("again")}</Button>}</p>}
      {!report && !failed && <div role="status" aria-label={t("loading")} className="grid gap-4"><div className="h-44 animate-pulse rounded-3xl bg-[#3b2719]/80" /><div className="h-80 animate-pulse rounded-[22px] bg-muted" /></div>}

      {report && !failed && <>
        <section className={cn(HERO, "grid items-center gap-5 p-5 @[760px]:p-7 @[860px]:grid-cols-[minmax(0,1fr)_auto] @[860px]:gap-8")} data-testid="profit-hero">
          <div className="grid gap-1.5">
            <p className="text-[#dcc9ba]">{t("hero.over", { from: day(report.from), to: day(report.to), count: report.items.length })}</p>
            <strong className="text-[28px] font-bold leading-[1.15] tracking-tight [text-wrap:balance] @[760px]:text-[34px]" data-testid="profit-headline">{report.items.length === 0 ? t("hero.empty") : worst ? t("hero.losing", { name: worst.name }) : t("hero.fine")}</strong>
            <p className="max-w-[62ch] text-[#dcc9ba]">{report.items.length === 0 ? t("hero.emptyText") : worst && perPiece(worst, worst.revenue) !== null ? t.rich("hero.losingText", { price: money(perPiece(worst, worst.revenue)!), cost: money(perPiece(worst, worst.cost)!), b: strong }) : t("hero.fineText")}</p>
          </div>
          {report.items.length > 0 && <dl className="flex gap-7 border-t border-white/15 pt-3.5 @[860px]:border-l @[860px]:border-t-0 @[860px]:pl-7 @[860px]:pt-0">
            <div><dt className="text-sm text-[#dcc9ba]">{t("hero.profit")}</dt><dd className="whitespace-nowrap text-xl font-bold tracking-tight tabular-nums @[760px]:text-[25px]" data-testid="profit-total">{money(report.profit)}</dd>{margin !== null && <dd className="text-[13px] text-[#dcc9ba]">{t("hero.share", { percent: margin })}</dd>}</div>
            {report.losing > 0 && <div><dt className="text-sm text-[#dcc9ba]">{t("hero.loss")}</dt><dd className="whitespace-nowrap text-xl font-bold tracking-tight tabular-nums text-[#ff9c8c] @[760px]:text-[25px]">{money(report.loss)}</dd><dd className="text-[13px] text-[#dcc9ba]">{t("hero.products", { count: report.losing })}</dd></div>}
          </dl>}
        </section>

        {report.items.length > 0 && <>
          <div role="group" aria-label={t("order.name")} className="flex flex-wrap gap-2">{ORDERS.filter((one) => one !== "losing" || report.losing > 0).map((one) => (
            <button key={one} type="button" data-crm-color-role="toggle" data-testid={`order-${one}`} aria-pressed={order === one} onClick={() => { setOrder(one); setShown(PAGE) }} className={cn("min-h-10 rounded-full border px-4 text-[14.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", order === one ? "border-foreground bg-foreground text-background" : "bg-card text-muted-foreground hover:text-foreground")}>{t(`order.${one}`)}{one === "losing" && <span className="ml-2 tabular-nums opacity-80">{report.losing}</span>}</button>
          ))}</div>
          <section className={cn(PANEL, "overflow-hidden")} data-testid="profit-list">
            <ul>{rows.slice(0, shown).map((one) => <ProductRow key={one.itemId} one={one} widest={widest} open={open === one.itemId} onOpen={() => setOpen(open === one.itemId ? null : one.itemId)} money={money} count={count} />)}</ul>
            {rows.length > shown && <div className="border-t p-3 text-center"><Button variant="ghost" onClick={() => setShown(shown + PAGE)}>{t("more", { count: rows.length - shown })}</Button></div>}
          </section>
        </>}

        {report.unknown.length > 0 && (
          <section className={cn(PANEL, "grid gap-3 p-5 @[760px]:p-6")} data-testid="profit-unknown">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="min-w-0 flex-1 basis-72"><b className="block text-lg font-bold tracking-tight">{t("unknown.title", { count: report.unknown.length })}</b><span className="text-muted-foreground">{t("unknown.text")}</span></p>
              <Button asChild variant="outline" className="h-11 !rounded-xl"><Link href="/accounting/cost">{t("unknown.go")}</Link></Button>
            </div>
            <ul className="text-[15px]">{report.unknown.slice(0, 10).map((one) => <li key={one.itemId} className="flex items-baseline justify-between gap-4 border-t py-2.5"><span className="min-w-0 break-words">{one.name} <span className="text-sm text-muted-foreground">{count(one.quantity)} {one.unit}</span></span><b className="whitespace-nowrap font-semibold tabular-nums">{money(one.revenue)}</b></li>)}</ul>
          </section>
        )}
      </>}
    </div>
  )
}

function ProductRow({ one, widest, open, onOpen, money, count }: { one: ProductProfit; widest: number; open: boolean; onOpen: () => void; money: (amount: number) => string; count: (value: number) => string }) {
  const t = useTranslations("productProfit")
  const loses = one.profit < 0, margin = marginOf(one), each = perPiece(one, one.profit), keep = priceToKeep(one)
  const strong = (text: React.ReactNode) => <b className="whitespace-nowrap font-semibold text-foreground">{text}</b>
  const cell = "rounded-[13px] bg-muted/70 px-3.5 py-2.5"
  return (
    <li className="border-t first:border-t-0" data-testid="profit-row" data-loses={loses}>
      <button type="button" data-crm-color-role="toggle" aria-expanded={open} onClick={onOpen} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2 px-4 py-3.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @[760px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_140px_84px] @[760px]:px-6">
        <span className="min-w-0"><b className="block break-words font-semibold">{one.name}</b><span className="text-sm text-muted-foreground">{count(one.quantity)} {one.unit}</span></span>
        <span aria-hidden className="relative h-3 @max-[760px]:col-span-2 @max-[760px]:row-start-2"><i className="absolute inset-y-[-4px] left-1/2 w-px bg-border" /><i className={cn("absolute inset-y-0 rounded-[4px]", loses ? "right-1/2 bg-[#d4452f]" : "left-1/2 bg-[#2f9e68]")} style={{ width: `${(Math.abs(one.profit) / widest) * 50}%` }} /></span>
        <span className="text-right"><b className={cn("block whitespace-nowrap font-bold tabular-nums", loses ? "text-red-700 dark:text-red-300" : "text-emerald-800 dark:text-emerald-300")}>{one.profit > 0 ? "+" : ""}{money(one.profit)}</b>{margin !== null && <span className="text-sm text-muted-foreground">{t("row.margin", { percent: margin })}</span>}</span>
        <span className="text-right text-[14.5px] font-semibold text-[#b23c05] underline-offset-4 hover:underline dark:text-[#ffb98f] @max-[760px]:hidden">{open ? t("row.close") : t("row.why")}</span>
      </button>
      {open && <div className="grid gap-3 px-4 pb-5 @[760px]:px-6" data-testid="profit-why">
        <dl className="grid grid-cols-2 gap-2 @[760px]:grid-cols-4">
          <div className={cell}><dt className="text-sm text-muted-foreground">{t("row.sales")}</dt><dd className="font-bold tabular-nums">{money(one.revenue)}</dd></div>
          <div className={cell}><dt className="text-sm text-muted-foreground">{t("row.cost")}</dt><dd className="font-bold tabular-nums">{money(-one.cost)}</dd></div>
          {each !== null && <><div className={cell}><dt className="text-sm text-muted-foreground">{t("row.price")}</dt><dd className="font-bold tabular-nums">{money(perPiece(one, one.revenue)!)}</dd></div>
            <div className={cell}><dt className="text-sm text-muted-foreground">{t("row.each")}</dt><dd className={cn("font-bold tabular-nums", loses && "text-red-700 dark:text-red-300")}>{money(each)}</dd></div></>}
        </dl>
        {loses ? keep !== null && <p className="text-[15px] text-muted-foreground">{t.rich("row.keep", { price: money(keep), b: strong })}</p> : margin !== null && <p className="text-[15px] text-muted-foreground">{t("row.left", { percent: margin })}</p>}
      </div>}
    </li>
  )
}
