"use client"

/** What the suppliers answered: side by side on a wide screen, one card per supplier on a phone. Without answers — the lines to buy. */
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Plus } from "lucide-react"
import { numText } from "@/components/record-card/numbers"
import { Block, localDay, sumText, useCardDays } from "@/components/record-card/look"
import { formatQuantity } from "@/components/procurement/format"
import { Button } from "@/components/ui/button"
import { getCurrencySymbol } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { bestPrices, coveredLines, isExpired, isOpen, liveOrders, quoteTotal, type QuoteItem, type RequestDetail, type RequestItem, type RequestQuote } from "./model"

const CHIP = "inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold"

export function RequestQuotes({ request, best, canPurchase, seesPrices, addHere, busy, onAdd, onOrder, onQuote }: {
  request: RequestDetail
  best: RequestQuote | null
  canPurchase: boolean
  seesPrices: boolean
  /** The band does not offer «add a quote» now: the button stands here. */
  addHere: boolean
  busy: boolean
  onAdd: () => void
  onOrder: (quote: RequestQuote) => void
  onQuote: (id: string, status: "received" | "rejected") => void
}) {
  const t = useTranslations("procurement.requestCard")
  const td = useTranslations("procurement.requestDetail")
  const tc = useTranslations("procurement.common")
  const locale = useLocale()
  const { day } = useCardDays()
  const today = localDay()
  const { items, quotes } = request
  const low = seesPrices ? bestPrices(quotes, today) : new Set<string>()
  const open = isOpen(request.status)

  /** A price may hold four digits after the point: they are not rounded away. */
  const price = (value: string, currency: string) => {
    const n = Number(value), cents = n * 100
    return Math.abs(cents - Math.round(cents)) > 1e-6 ? `${numText(n, locale, 4)}\u00a0${getCurrencySymbol(currency)}` : sumText(n, currency, locale)
  }
  const amount = (quantity: string, unit: string | null) => `${formatQuantity(quantity, locale)}${unit ? ` ${unit}` : ""}`
  const lineOf = (quote: RequestQuote, item: RequestItem) => quote.items.find((line) => line.requestItemId === item.id)

  const head = (quote: RequestQuote) => (
    <div className="grid content-start gap-1 text-sm font-normal text-muted-foreground">
      <span className="text-[15px] font-bold leading-tight text-foreground [overflow-wrap:anywhere]">{quote.supplier.name}</span>
      {quote.leadTimeDays !== null && <span>{t("lead", { count: quote.leadTimeDays })}</span>}
      {quote.validUntil && <span className={cn(isExpired(quote, today) && "font-semibold text-red-700 dark:text-red-400")}>{t(isExpired(quote, today) ? "expired" : "valid", { day: day(quote.validUntil) })}</span>}
      {quote.terms && <span className="[overflow-wrap:anywhere]">{quote.terms}</span>}
      {quote.note && <span className="[overflow-wrap:anywhere]">{quote.note}</span>}
    </div>
  )
  const cell = (quote: RequestQuote, item: RequestItem, line: QuoteItem | undefined) => {
    if (!line) return <span className="text-sm text-muted-foreground">{td("notQuoted")}</span>
    const lowest = low.has(`${quote.id}:${item.id}`)
    return (
      <span className="inline-grid justify-items-end gap-0.5">
        <span className={cn("tabular-nums", lowest && "rounded-lg bg-emerald-100 px-2 py-0.5 font-bold text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-300")} data-lowest={lowest || undefined}>
          {seesPrices && line.unitPrice !== null ? price(line.unitPrice, quote.currency) : "✓"}{lowest && <span className="sr-only"> · {td("best")}</span>}
        </span>
        {Number(line.quantity) !== Number(item.quantity) && <span className="text-xs text-amber-800 dark:text-amber-300">{t("offers", { amount: amount(line.quantity, item.unit) })}</span>}
      </span>
    )
  }
  const foot = (quote: RequestQuote, wide: boolean) => {
    const covered = coveredLines(quote, items), orders = liveOrders(request).filter((order) => order.quoteId === quote.id)
    return (
      <div className={cn("grid gap-2", wide && "justify-items-end")}>
        {seesPrices && <span className="text-lg font-bold tabular-nums">{sumText(quoteTotal(quote), quote.currency, locale)}</span>}
        <span className={cn("flex flex-wrap gap-1.5 empty:hidden", wide && "justify-end")}>
          {covered < items.length && <span className={cn(CHIP, "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300")}>{t("covered", { count: covered, all: items.length })}</span>}
          {quote.status === "rejected" && <span className={cn(CHIP, "bg-muted text-muted-foreground")}>{td("rejected")}</span>}
          {open && orders.length === 0 && seesPrices && best?.id === quote.id && quotes.length > 1 && <span className={cn(CHIP, "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-300")}>{t("lowestSum")}</span>}
        </span>
        <span className={cn("flex flex-wrap gap-2 empty:hidden", wide ? "justify-end" : "[&>button]:flex-1")}>
          {orders.map((order) => <Link key={order.id} href={`/procurement/orders/${order.id}`} data-testid={`quote-ordered-${quote.id}`} className="inline-flex min-h-11 items-center font-semibold text-emerald-800 underline-offset-4 hover:underline dark:text-emerald-300">{t("orderedAs", { number: order.number })}</Link>)}
          {canPurchase && open && orders.length === 0 && quote.status !== "rejected" && <Button variant="outline" className="min-h-11 rounded-xl" disabled={busy} data-testid={`quote-order-${quote.id}`} onClick={() => onOrder(quote)}>{td("makeOrder")}</Button>}
          {canPurchase && open && quote.status === "received" && <Button variant="ghost" className="min-h-11 rounded-xl text-muted-foreground" disabled={busy} data-testid={`quote-reject-${quote.id}`} onClick={() => onQuote(quote.id, "rejected")}>{td("reject")}</Button>}
          {canPurchase && open && quote.status === "rejected" && <Button variant="ghost" className="min-h-11 rounded-xl" disabled={busy} data-testid={`quote-restore-${quote.id}`} onClick={() => onQuote(quote.id, "received")}>{td("restore")}</Button>}
        </span>
      </div>
    )
  }
  const what = (item: RequestItem) => <><span className="font-medium [overflow-wrap:anywhere]">{item.name}</span>{item.note && <span className="block text-sm text-muted-foreground [overflow-wrap:anywhere]">{item.note}</span>}</>
  const dim = (quote: RequestQuote) => (quote.status === "rejected" ? "opacity-55" : "")

  return (
    <Block
      id="request-quotes" testId="request-quotes" className="scroll-mt-24" title={quotes.length > 0 ? td("quotesTitle") : t("toBuy")}
    >
      {quotes.length > 0 && <p className="mb-3 text-sm text-muted-foreground">{seesPrices ? <>{t("perUnit")}{low.size > 0 && ` ${t("greenIsLowest")}`}</> : td("pricesHidden")}</p>}
      {quotes.length === 0 ? (
        <ul className="divide-y">
          {items.map((item) => <li key={item.id} className="flex items-baseline justify-between gap-4 py-3 first:pt-0 last:pb-0"><span className="min-w-0">{what(item)}</span><span className="shrink-0 tabular-nums">{amount(item.quantity, item.unit)}</span></li>)}
        </ul>
      ) : <>
        <div className="hidden overflow-x-auto @[760px]:block">
          <table className="w-full text-[15px]">
            <thead>
              <tr className="border-b align-top">
                <th className="min-w-[180px] py-2 pr-4 text-left text-sm font-medium text-muted-foreground">{tc("item")}</th>
                <th className="whitespace-nowrap py-2 pr-4 text-right text-sm font-medium text-muted-foreground">{tc("quantity")}</th>
                {quotes.map((quote) => <th key={quote.id} data-testid={`quote-${quote.id}`} className={cn("min-w-[170px] max-w-[260px] py-2 pl-4 text-right", dim(quote))}>{head(quote)}</th>)}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-b align-top">
                  <td className="py-3 pr-4">{what(item)}</td>
                  <td className="whitespace-nowrap py-3 pr-4 text-right tabular-nums">{amount(item.quantity, item.unit)}</td>
                  {quotes.map((quote) => <td key={quote.id} className={cn("py-3 pl-4 text-right", dim(quote))}>{cell(quote, item, lineOf(quote, item))}</td>)}
                </tr>
              ))}
              <tr className="align-top">
                <td className="py-3 pr-4 font-semibold" colSpan={2}>{seesPrices ? td("quoteTotal") : ""}</td>
                {quotes.map((quote) => <td key={quote.id} className={cn("py-3 pl-4", quote.status === "rejected" && "[&>div>span:first-child]:opacity-55")}>{foot(quote, true)}</td>)}
              </tr>
            </tbody>
          </table>
        </div>
        <ul className="grid gap-3 @[760px]:hidden">
          {quotes.map((quote) => (
            <li key={quote.id} className="grid gap-3 rounded-2xl border p-3.5">
              <div className={dim(quote)}>{head(quote)}</div>
              <ul className={cn("divide-y border-y", dim(quote))}>
                {items.map((item) => <li key={item.id} className="flex items-baseline justify-between gap-3 py-2.5"><span className="min-w-0">{what(item)}<span className="block text-sm text-muted-foreground">{amount(item.quantity, item.unit)}</span></span><span className="shrink-0 text-right">{cell(quote, item, lineOf(quote, item))}</span></li>)}
              </ul>
              {foot(quote, false)}
            </li>
          ))}
        </ul>
      </>}
      {canPurchase && open && addHere && <Button variant="outline" className="mt-4 min-h-11 rounded-xl max-[480px]:w-full" disabled={busy} data-testid="request-add-quote" onClick={onAdd}><Plus className="mr-1.5 h-4 w-4" />{td("addQuote")}</Button>}
    </Block>
  )
}
