"use client"

/** The pieces the screens of «Цены» share (ERP card 047g; the owner's pictures docs/mockups/erp-prices): the bar «закупка | остаётся», a price with «−» and «+», the day new prices begin, the rounding. */
import { useCallback, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, Minus, Plus } from "lucide-react"
import { CHOICE, chosen } from "@/components/erp/document-steps"
import { figure, GO } from "@/components/erp/payment-parts"
import { useDays } from "@/components/erp/work-parts"
import { Input } from "@/components/ui/input"
import { fromUnits, readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { monthCase } from "@/lib/erp/month-cases"
import { PRICE_STEPS, RETAIL, type PriceKind, type PriceStep } from "@/lib/erp/prices"
import { dayAfter } from "@/lib/erp/reserve"
import { cn } from "@/lib/utils"

export const PRICES_ADDRESS = "/warehouse/prices"
export const priceItemAddress = (id: string) => `${PRICES_ADDRESS}/items/${encodeURIComponent(id)}`
export const kindAddress = (id: string) => `${PRICES_ADDRESS}/kinds/${encodeURIComponent(id)}`
const cents = (text: string) => toUnits(text, SCALE.price)
export const isLoss = (stays: string | null) => stays !== null && cents(stays) <= 0n
/** «12.00» → «12», «7.50» → «7,5». */
export const percentText = (percent: string) => String(Number(percent)).replace(".", ",").replace("-", "−")

export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)} data-testid="prices-back"><ArrowLeft className="size-4" aria-hidden /> {children}</Link>
}

/** The retail kind has no name of its own in the books: it is named in the reader's language. */
export function useKindWords() {
  const t = useTranslations("erpWork.prices")
  const name = useCallback((kind: Pick<PriceKind, "id" | "name">) => (kind.id === RETAIL ? t("retail") : kind.name), [t])
  const rule = useCallback((kind: PriceKind) => (kind.id === RETAIL ? t("rules.own") : t(`rules.${kind.basis}`, { percent: percentText(kind.percent) })), [t])
  return { name, rule }
}

/** One price, split: what the goods were bought for and what stays of it. Red — it is sold for less than it was bought. */
export function PriceBar({ purchase, stays, big = false, testId }: { purchase: string | null; stays: string | null; big?: boolean; testId?: string }) {
  const t = useTranslations("erpWork.prices")
  if (!purchase || stays === null) return <span className="block text-sm tabular-nums text-muted-foreground" data-testid={testId}>{purchase ? t("bar.bought", { sum: figure(purchase) }) : t("neverBought")}</span>
  const buy = Number(cents(purchase)), left = Number(cents(stays)), bad = left <= 0
  // A narrow part still holds its figure.
  const part = Math.max(Math.abs(left), buy * 0.18)
  return (
    <span className={cn("flex overflow-hidden rounded-xl text-sm font-bold tabular-nums", big ? "h-11" : "h-9")} data-testid={testId}>
      <span className="flex min-w-max items-center bg-[#efe4d9] px-2.5 text-[#26221e]" style={{ flexGrow: buy, flexBasis: 0 }}>{t("bar.bought", { sum: figure(purchase) })}</span>
      <span className={cn("flex min-w-max items-center px-2.5 text-white", bad ? "bg-[#c62828]" : "bg-[#1f7a4a]")} style={{ flexGrow: part, flexBasis: 0 }}>{bad ? figure(stays) : t(big ? "bar.stays" : "bar.plus", { sum: figure(stays) })}</span>
    </span>
  )
}

/** A price: «−» and «+» go by the rounding, a figure is typed as it is. */
export function PriceStepper({ value, step, label, onChange, testId, wide = false }: { value: string; step: PriceStep; label: string; onChange: (value: string) => void; testId: string; wide?: boolean }) {
  const t = useTranslations("erpWork.steps")
  const [typed, setTyped] = useState<string | null>(null)
  // «−» and «+» go by ten kopecks where the company rounds to one: a kopeck a press is no way to go anywhere.
  const by = cents(step === "0.01" ? "0.10" : step)
  const move = (sign: 1n | -1n) => { const next = cents(value) + sign * by; if (next > 0n) { setTyped(null); onChange(fromUnits(next, SCALE.price)) } }
  const leave = () => {
    if (typed === null) return
    const read = readNumber(typed)
    setTyped(null)
    if (read !== null && !read.startsWith("-") && cents(read) > 0n) onChange(fromUnits(cents(read), SCALE.price))
  }
  const button = "grid h-12 w-12 shrink-0 place-items-center hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
  return (
    <span className={cn("flex items-center overflow-hidden rounded-xl border bg-card", wide ? "w-full" : "w-52")}>
      <button type="button" className={button} onClick={() => move(-1n)} aria-label={`${label}: ${t("less")}`} data-testid={`${testId}-less`}><Minus className="size-5" aria-hidden /></button>
      <input inputMode="decimal" autoComplete="off" value={typed ?? figure(value)} aria-label={label} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setTyped(event.target.value)} onBlur={leave} onKeyDown={(event) => { if (event.key === "Enter") leave() }}
        className="h-12 w-full min-w-0 bg-transparent text-center text-xl font-extrabold tabular-nums focus:bg-primary/8 focus:outline-none" data-testid={testId} />
      <button type="button" className={button} onClick={() => move(1n)} aria-label={`${label}: ${t("more")}`} data-testid={`${testId}-more`}><Plus className="size-5" aria-hidden /></button>
    </span>
  )
}

/** How many per cent: the figure large, a press is one per cent. */
export function Percent({ value, least, most, label, signed = false, onChange }: { value: string; least: number; most: number; label: string; /** «+5 %». */ signed?: boolean; onChange: (value: string) => void }) {
  const t = useTranslations("erpWork.steps")
  const [typed, setTyped] = useState<string | null>(null)
  const number = Number(value)
  const put = (next: number) => { setTyped(null); onChange(String(Math.min(most, Math.max(least, Math.round(next * 100) / 100)))) }
  const leave = () => {
    if (typed === null) return
    const read = readNumber(typed.replace(/[%+]/g, "").replace("−", "-"))
    if (read === null) setTyped(null)
    else put(Number(read))
  }
  const button = "grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-card shadow-xs hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
  return (
    <span className="flex items-center gap-2 rounded-2xl bg-muted/60 p-2" data-testid="percent">
      <button type="button" className={button} onClick={() => put(number - 1)} aria-label={`${label}: ${t("less")}`} data-testid="percent-less"><Minus className="size-6" aria-hidden /></button>
      <input inputMode="decimal" autoComplete="off" value={typed ?? `${signed && number > 0 ? "+" : ""}${percentText(value)}%`} aria-label={label} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setTyped(event.target.value)} onBlur={leave} onKeyDown={(event) => { if (event.key === "Enter") leave() }}
        className="h-14 w-full min-w-0 rounded-xl bg-transparent text-center text-4xl font-extrabold tabular-nums focus:bg-card focus:outline-none" data-testid="percent-value" />
      <button type="button" className={button} onClick={() => put(number + 1)} aria-label={`${label}: ${t("more")}`} data-testid="percent-more"><Plus className="size-6" aria-hidden /></button>
    </span>
  )
}

export function StepChoice({ value, onChange }: { value: PriceStep; onChange: (step: PriceStep) => void }) {
  return (
    <span className="grid grid-cols-5 gap-2" role="group">
      {PRICE_STEPS.map((one) => <button key={one} type="button" aria-pressed={value === one} onClick={() => onChange(one)} className={cn(chosen(value === one), "min-h-11 justify-center px-1 py-1 text-center font-bold tabular-nums")} data-testid={`step-${one}`}>{figure(one)}</button>)}
    </span>
  )
}

/** «С какого дня?»: today, tomorrow, the first of the next month, any other day. */
export function DayChoice({ today, value, onChange }: { today: string; value: string; onChange: (day: string) => void }) {
  const t = useTranslations("erpWork.prices.from")
  const { day } = useDays(undefined, true)
  const [year, month] = today.split("-").map(Number)
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`
  const ready = [["today", today], ["tomorrow", dayAfter(today, 1)], ...(next === dayAfter(today, 1) ? [] : [["month", next]])] as [string, string][]
  const [other, setOther] = useState(() => !ready.some(([, one]) => one === value))
  return (
    <span className="block space-y-2" data-testid="from-day">
      <span className="grid grid-cols-2 gap-2 @[40rem]:grid-cols-4" role="group" aria-label={t("name")}>
        {ready.map(([key, one]) => (
          <button key={key} type="button" aria-pressed={!other && value === one} onClick={() => { setOther(false); onChange(one) }} className={cn(CHOICE, chosen(!other && value === one), "min-h-14 flex-col items-start gap-0 px-3.5 py-2")} data-testid={`from-${key}`}>
            <b className="leading-tight">{t(key)}</b><span className="text-sm text-muted-foreground">{day(one)}</span>
          </button>
        ))}
        <button type="button" aria-pressed={other} onClick={() => setOther(true)} className={cn(CHOICE, chosen(other), "min-h-14 flex-col items-start gap-0 px-3.5 py-2")} data-testid="from-other">
          <b className="leading-tight">{t("other")}</b><span className="text-sm text-muted-foreground">{t("calendar")}</span>
        </button>
      </span>
      {other && <Input type="date" min={today} max={dayAfter(today, 366)} value={value} onChange={(event) => { if (event.target.value) onChange(event.target.value) }} aria-label={t("other")} className="h-12 w-full max-w-60 text-base" data-testid="from-date" />}
    </span>
  )
}

/** «с сегодня», «с 1 января»: how the main button ends. */
export function useFrom(today: string) {
  const t = useTranslations("erpWork.prices.from")
  const locale = useLocale()
  const { day } = useDays(undefined, true)
  return useCallback((from: string) => (from === today ? t("sinceToday") : from === dayAfter(today, 1) ? t("sinceTomorrow") : t("since", { day: locale === "az" ? `${Number(from.slice(8))} ${monthCase("az", from, "from")}` : day(from) })), [day, locale, t, today])
}
