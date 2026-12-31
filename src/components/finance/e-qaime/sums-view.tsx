"use client"

/** «Alış və satış»: what was bought or sold, against the days before, whose price moved, from whom and what. Every figure is the server's. */
import { ArrowRight } from "lucide-react"
import { PANEL } from "@/components/invoices/board/kit"
import { useEQaimeAnalysis } from "@/lib/finance/hooks"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"
import { Periods, Side, TOOLS } from "./invoices-view"
import { TONE, useEQaimeWords } from "./kit"

const OUT = "bg-[#f58a3c] dark:bg-[#f29a58]"
const IN = "bg-[#2f9d63] dark:bg-[#57bf8a]"
type What = "bought" | "sold"

export function SumsView({ own, period, periods, today, side, onSide, onPeriod }: { own: string | null; period: string; periods: readonly string[]; today: string; side: What; onSide: (side: What) => void; onPeriod: (id: string) => void }) {
  const words = useEQaimeWords()
  const { t, money, price, percent, quantity, day, locale } = words
  const { data, isError } = useEQaimeAnalysis(period, own ?? "")
  const top = (
    <div className={cn(TOOLS, "justify-between p-3 @[760px]:px-4")}>
      <Side label={t("view.sums")} value={side} onPick={onSide} options={(["bought", "sold"] as const).map((id) => ({ id, label: t(`sums.${id}`) }))} />
      <Periods periods={periods} value={period} today={today} onPick={onPeriod} />
    </div>
  )
  if (isError && !data) return <div className="grid gap-3.5"><div className={PANEL}>{top}</div><p role="alert" className={cn(PANEL, "py-12 text-center text-red-700 dark:text-red-400")}>{t("failed")}</p></div>
  if (!data) return <div className="grid gap-3.5"><div className={PANEL}>{top}</div><div role="status" aria-label={t("loading")} className="h-96 animate-pulse rounded-[22px] bg-muted" /></div>

  const figures = data[side]
  const highest = Math.max(...data.months.map((one) => one[side]), 0.01)
  const parties = side === "bought" ? data.suppliers : data.customers
  const goods = side === "bought" ? data.boughtProducts : data.soldProducts
  const color = side === "bought" ? OUT : IN
  const bar = (key: string, name: string, sub: string, net: number, widest: number) => (
    <li key={key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3.5 gap-y-1 py-2">
      <span className="leading-snug [overflow-wrap:anywhere]">{name}<small className="block text-[13.5px] text-muted-foreground">{sub}</small></span><b className="whitespace-nowrap font-semibold tabular-nums">{money(net)}</b>
      <i aria-hidden className={cn("col-span-2 h-[9px] min-w-[5px] rounded-full", color)} style={{ width: `${Math.max(0, (net / Math.max(widest, 0.01)) * 100)}%` }} />
    </li>
  )
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5" data-testid="eqaime-sums">
      <section className={PANEL}>
        <div className="border-b">{top}</div>
        <div className="grid items-end gap-x-9 gap-y-5 p-4 @[760px]:p-5 @[900px]:grid-cols-[minmax(0,1fr)_minmax(0,1.9fr)]">
        <div>
          <p className="font-medium text-muted-foreground">{t(`sums.${side}In`, { period: words.period(period, today) })}</p>
          <p className="whitespace-nowrap text-[32px] font-bold leading-tight tracking-[-0.03em] tabular-nums @[760px]:text-[38px]" data-testid="sums-net">{money(figures.net)}</p>
          <p className="text-[15px] leading-snug text-muted-foreground" data-testid="sums-change">{figures.change === null ? t("sums.noBefore") : figures.change === 0 ? t("sums.same", { from: day(data.previous.from), to: day(data.previous.to) }) : t(figures.change > 0 ? "sums.up" : "sums.down", { change: percent(figures.change), from: day(data.previous.from), to: day(data.previous.to) })}</p>
          <p className="text-[15px] leading-snug text-muted-foreground">{t("sums.note", { count: figures.count, vat: money(figures.vat) })}</p>
        </div>
        <div className="grid grid-cols-12" role="img" aria-label={t("sums.year")}>
          {data.months.map((one) => {
            const here = one.month.startsWith(period)
            return (
              <div key={one.month} className="grid grid-cols-[minmax(0,1fr)] justify-items-center gap-1.5" title={`${words.period(one.month, today)}: ${money(one[side])}`}>
                <span className="flex h-[112px] w-full items-end justify-center @[760px]:h-[128px]"><i className={cn("w-[19px] min-w-0 shrink rounded-b-sm rounded-t-[6px]", here ? "bg-[#c8460b]" : color)} style={{ height: `max(${(Math.max(one[side], 0) / highest) * 100}%, 2px)` }} /></span>
                <span className={cn("text-[11.5px] font-semibold tracking-tight @[760px]:text-[13px]", here ? "text-orange-800 dark:text-orange-300" : "text-muted-foreground")}>{formatDate(`${one.month}-01T00:00:00.000Z`, locale, { month: "short", timeZone: "UTC" }).replace(".", "").slice(0, 3)}</span>
              </div>
            )
          })}
        </div>
        </div>
      </section>
      {side === "bought" && figures.count > 0 && (
        <section className={cn(PANEL, "p-4 @[760px]:p-5")} data-testid="sums-prices">
          <h2 className="text-[18px] font-bold tracking-tight">{t("sums.prices")}</h2>
          {data.prices.length === 0 ? <p className="pt-2 text-muted-foreground">{t("sums.pricesNone")}</p> : (
            <ul className="divide-y">
              {data.prices.map((one) => (
                <li key={`${one.supplierVoen ?? one.supplier}|${one.product}|${one.unit}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-0.5 py-3 @[760px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(150px,auto)]" data-testid="price-change">
                  <div className="min-w-0"><b className="block font-semibold leading-snug [overflow-wrap:anywhere]">{one.product}</b><span className="block text-[13.5px] text-muted-foreground">{one.supplier}</span></div>
                  <p className="col-start-1 flex flex-wrap items-center gap-x-2 font-semibold tabular-nums @[760px]:col-start-2"><span className="text-muted-foreground">{price(one.before)}</span><ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden /><span className="whitespace-nowrap">{price(one.now)} ₼{one.unit && ` / ${one.unit}`}</span></p>
                  <p className={cn("col-start-2 row-span-2 row-start-1 text-right text-[17px] font-bold tabular-nums @[760px]:col-start-3 @[760px]:row-span-1", one.change > 0 ? TONE.bad : TONE.good)}>{one.change > 0 ? "+" : "−"}{percent(one.change)}%<small className="block text-[13.5px] font-medium text-muted-foreground">{t(one.extra >= 0 ? "sums.over" : "sums.saved", { sum: money(Math.abs(one.extra)) })}</small></p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {figures.count > 0 && (
        <div className="grid gap-3.5 @[900px]:grid-cols-2">
          <section className={cn(PANEL, "p-4 @[760px]:p-5")}><h2 className="pb-1 text-[18px] font-bold tracking-tight">{t(side === "bought" ? "sums.from" : "sums.to")}</h2><ul>{parties.map((one) => bar(one.voen ?? one.name, one.name, t("sums.invoices", { count: one.count, share: quantity(one.share) }), one.net, parties[0].net))}</ul></section>
          <section className={cn(PANEL, "p-4 @[760px]:p-5")}><h2 className="pb-1 text-[18px] font-bold tracking-tight">{t(side === "bought" ? "sums.goodsBought" : "sums.goodsSold")}</h2><ul>{goods.map((one) => bar(`${one.name}|${one.unit}`, one.name, `${quantity(one.quantity)} ${one.unit}`, one.net, goods[0].net))}</ul></section>
        </div>
      )}
      <p className="text-[14px] leading-snug text-muted-foreground">{t("sums.basis")}{data.leftOut > 0 && ` ${t("sums.leftOut", { count: data.leftOut })}`}{data.capped && ` ${t("cappedYear")}`}</p>
    </div>
  )
}
