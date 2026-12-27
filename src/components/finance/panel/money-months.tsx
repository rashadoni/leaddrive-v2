"use client"

/**
 * «Aylar üzrə pul» — the former «Overview»: twelve months of what came and what went, and what the picked month went on.
 * Every figure opens the payments it is made of; they are counted by the same functions as the list (lib/finance/money).
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { getCurrencySymbol } from "@/lib/currency"
import { useMoneyYear } from "@/lib/finance/hooks"
import { NOT_CHECKED, wentOn } from "@/lib/finance/money/money"
import { cents } from "@/lib/finance/open-items"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"
import { useBankWords } from "../bank/kit"
import { monthName } from "../bank/money-feed"

const IN = "bg-[#2f9d63] dark:bg-[#57bf8a]"
const OUT = "bg-[#f58a3c] dark:bg-[#f29a58]"
const SEGMENT = "min-h-10 rounded-[10px] px-3.5 text-[14.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm text-muted-foreground hover:text-foreground dark:aria-pressed:bg-white/15"
const LINE = "flex w-full items-baseline justify-between gap-3 rounded-xl px-2.5 py-1.5 text-left font-medium"
const PRESS = "transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
const short = (text: string) => text.replace(/[.,]00(?=\u00a0)/, "").replace(/\u00a0[^\u00a0]*$/, "")

export function MoneyMonths({ year, currency, onYear, onOpen }: {
  /** null — this year. */
  year: number | null
  currency: string
  onYear: (year: number) => void
  /** The list of «Bank» with these payments. */
  onOpen: (query: string) => void
}) {
  const t = useTranslations("finance.panel.months")
  const words = useBankWords()
  const { locale } = words
  const [asked, setAsked] = useState<string | null>(null)
  /** undefined — nobody has pressed: this month; null — the whole year. */
  const [pressed, setPressed] = useState<number | null | undefined>(undefined)
  const { data } = useMoneyYear(year, asked ?? currency)
  if (!data) return <section className={cn(PANEL, "h-[420px] animate-pulse")} role="status" aria-label={t("title")} />

  const month = pressed === undefined ? data.thisMonth : pressed
  const highest = Math.max(...data.months.flatMap((one) => [one.came, one.went, one.plan ?? 0]), 0.01)
  const picked = month === null ? data.months : [data.months[month]]
  const total = (key: "came" | "went") => cents(picked.reduce((sum, one) => sum + one[key], 0))
  const [came, went] = [total("came"), total("went")]
  const plan = picked.some((one) => one.plan !== null) ? cents(picked.reduce((sum, one) => sum + (one.plan ?? 0), 0)) : null
  const noDay = picked.reduce((sum, one) => sum + one.noDay, 0)
  const on = wentOn(data, month)
  const widest = Math.max(...on.named.map((one) => one.amount), on.unchecked, 0.01)
  const sum = (amount: number) => short(words.money(amount, data.currency))
  const period = month === null ? String(data.year) : `${data.year}-${String(month + 1).padStart(2, "0")}`
  const open = (next: Record<string, string>) => onOpen(new URLSearchParams({ view: "money", period, currency: data.currency, ...next }).toString())
  const name = (index: number) => monthName(`${data.year}-${String(index + 1).padStart(2, "0")}`, locale)
  const empty = data.months.every((one) => one.came === 0 && one.went === 0)
  const spent = (category: string, amount: number, unchecked = false) => (
    <button key={category} type="button" data-testid="went-on" data-category={category} onClick={() => open({ side: "out", category })} className={cn("grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 rounded-xl px-2.5 pb-2 pt-1.5 text-left font-medium", PRESS)}>
      <span className={cn("[overflow-wrap:anywhere]", unchecked && "text-muted-foreground")}>{words.category(category)}</span><b className="whitespace-nowrap font-semibold tabular-nums">{sum(amount)}</b>
      <i aria-hidden className={cn("col-span-2 h-[9px] min-w-[5px] rounded-full transition-[width] duration-500 motion-reduce:transition-none", unchecked ? "bg-[repeating-linear-gradient(-45deg,#a89f98_0_5px,transparent_5px_9px)]" : OUT)} style={{ width: `${(amount / widest) * 100}%` }} />
    </button>
  )

  return (
    <section className={cn(PANEL, "grid grid-cols-[minmax(0,1fr)] gap-3.5 p-4 @[760px]:p-5")} data-testid="money-months">
      <header className="flex flex-wrap items-center gap-2.5">
        <h2 className="mr-auto text-[18px] font-bold tracking-tight @max-[620px]:basis-full">{t("title")}</h2>
        {data.currencies.length > 1 && <div role="group" aria-label={t("currency")} className="inline-flex gap-1 rounded-[13px] bg-[#e4e1de] p-1 dark:bg-muted">{data.currencies.map((code) => <button key={code} type="button" data-crm-color-role="toggle" aria-pressed={data.currency === code} aria-label={code} data-testid={`months-${code}`} onClick={() => setAsked(code)} className={SEGMENT}>{getCurrencySymbol(code)}</button>)}</div>}
        <div role="group" aria-label={t("yearPick")} className="inline-flex gap-1 rounded-[13px] bg-[#e4e1de] p-1 dark:bg-muted">{data.years.map((one) => <button key={one} type="button" data-crm-color-role="toggle" aria-pressed={data.year === one} data-testid={`year-${one}`} onClick={() => { onYear(one); setPressed(undefined) }} className={SEGMENT}>{one}</button>)}</div>
      </header>

      {empty ? <p className="py-10 text-center text-muted-foreground" data-testid="months-empty">{t("nothingYear")}</p> : <>
        <div role="group" aria-label={t("pick")} className="grid grid-cols-12 @[760px]:gap-1">
          {data.months.map((one, index) => (
            <button key={index} type="button" data-crm-color-role="toggle" data-testid={`month-${index + 1}`} aria-pressed={month === index} disabled={one.came === 0 && one.went === 0} aria-label={t("bar", { month: name(index), came: sum(one.came), went: sum(one.went) })} onClick={() => setPressed(index)}
              className="grid grid-cols-[minmax(0,1fr)] justify-items-center gap-1.5 rounded-[10px] px-px pb-1.5 pt-2 transition-colors enabled:hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 aria-pressed:bg-orange-50 aria-pressed:ring-1 aria-pressed:ring-orange-300 @[760px]:rounded-2xl dark:aria-pressed:bg-orange-500/15">
              <span className="relative flex h-[112px] w-full items-end justify-center gap-0.5 @[760px]:h-[168px] @[760px]:gap-[3px]">
                <i aria-hidden className={cn("w-[19px] min-w-0 shrink rounded-t-[5px] rounded-b-sm transition-[height] duration-500 motion-reduce:transition-none @[760px]:rounded-t-[7px]", IN)} style={{ height: `max(${(one.came / highest) * 100}%, 2px)` }} />
                <i aria-hidden className={cn("w-[19px] min-w-0 shrink rounded-t-[5px] rounded-b-sm transition-[height] duration-500 motion-reduce:transition-none @[760px]:rounded-t-[7px]", OUT)} style={{ height: `max(${(one.went / highest) * 100}%, 2px)` }} />
                {one.plan !== null && <i aria-hidden className="absolute inset-x-0.5 border-t-2 border-dashed border-foreground/50" style={{ bottom: `${(one.plan / highest) * 100}%` }} />}
              </span>
              <span className={cn("text-[12px] font-semibold tracking-tight @[760px]:text-[14px]", month === index ? "text-orange-800 dark:text-orange-300" : "text-muted-foreground")}>{formatDate(`${data.year}-${String(index + 1).padStart(2, "0")}-01T00:00:00.000Z`, locale, { month: "short", timeZone: "UTC" }).slice(0, 3)}</span>
            </button>
          ))}
        </div>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[14.5px] font-medium text-muted-foreground">
          <span className="inline-flex items-center gap-2"><i aria-hidden className={cn("h-3 w-3 rounded", IN)} />{t("came")}</span><span className="inline-flex items-center gap-2"><i aria-hidden className={cn("h-3 w-3 rounded", OUT)} />{t("went")}</span>
          {data.months.some((one) => one.plan !== null) && <span className="inline-flex items-center gap-2"><i aria-hidden className="w-3.5 border-t-2 border-dashed border-foreground/50" />{t("plan")}</span>}
          {month === null ? <span className="@[620px]:ml-auto">{t("press")}</span> : <button type="button" data-testid="whole-year" onClick={() => setPressed(null)} className="rounded font-semibold text-[#a53a06] underline decoration-[#e8b89a] underline-offset-4 hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[620px]:ml-auto dark:text-orange-300">{t("whole")}</button>}
        </p>
        <div className="grid gap-x-8 gap-y-5 border-t pt-4 @[760px]:grid-cols-[minmax(0,280px)_minmax(0,1fr)] @[1010px]:grid-cols-[minmax(0,310px)_minmax(0,1fr)]">
          <div className="-mx-2.5 grid content-start gap-0.5">
            <h3 className="px-2.5 pb-1 text-[18px] font-bold tracking-tight" data-testid="picked-month">{month === null ? t("year", { year: data.year }) : name(month)}</h3>
            <button type="button" className={cn(LINE, PRESS)} data-testid="month-came" onClick={() => open({ side: "in" })}><span className="text-muted-foreground">{t("came")}</span><b className="whitespace-nowrap text-[18px] font-bold tracking-tight tabular-nums text-emerald-700 dark:text-emerald-400">+{sum(came)}</b></button>
            <button type="button" className={cn(LINE, PRESS)} data-testid="month-went" onClick={() => open({ side: "out" })}><span className="text-muted-foreground">{t("went")}</span><b className="whitespace-nowrap text-[18px] font-bold tracking-tight tabular-nums">−{sum(went)}</b></button>
            <p className={LINE}><span className="text-muted-foreground">{t("left")}</span><b className={cn("whitespace-nowrap text-[18px] font-bold tracking-tight tabular-nums", came < went && "text-red-700 dark:text-red-400")} data-testid="month-left">{came < went ? "−" : "+"}{sum(Math.abs(cents(came - went)))}</b></p>
            {plan !== null && <p className={LINE}><span className="text-muted-foreground">{t("plan")}</span><b className="whitespace-nowrap font-semibold tabular-nums">{sum(plan)}</b></p>}
            <Button variant="outline" className="mx-2.5 mt-2.5 h-auto min-h-11 !whitespace-normal !rounded-xl py-2 text-[15px]" data-testid="month-payments" onClick={() => open({})}>{t("payments")}</Button>
          </div>
          <div className="-mx-2.5 grid content-start gap-1">
            <h3 className="px-2.5 pb-1 text-[18px] font-bold tracking-tight">{t("on")}</h3>
            {went === 0 && <p className="px-2.5 text-muted-foreground">{t("nothing")}</p>}
            {on.named.map((one) => spent(one.category, one.amount))}
            {on.unchecked > 0 && spent(NOT_CHECKED, on.unchecked, true)}
            {on.rest > 0 && <p className="px-2.5 text-[14.5px] text-muted-foreground" data-testid="went-rest">{t("rest", { sum: sum(on.rest) })}</p>}
          </div>
        </div>
        {noDay > 0 && <p className="text-[14px] text-muted-foreground" data-testid="no-day">{t("noDay", { count: noDay })}</p>}
      </>}
    </section>
  )
}
