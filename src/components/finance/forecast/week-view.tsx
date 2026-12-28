"use client"

/** One week in full: how it begins, what comes, what goes, how it ends — and beside it what could be done. */
import { useState } from "react"
import Link from "next/link"
import { ArrowLeft, ArrowRight, CalendarDays, Check, Phone } from "lucide-react"
import { PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { stepsFor, weekOf, type Forecast, type ForecastFacts, type ForecastTry } from "@/lib/finance/forecast/weeks"
import { cn } from "@/lib/utils"
import { Switch, useForecastWords } from "./kit"

const SHOWN = 12

export function WeekCard({ forecast, facts, week, onWeek }: { forecast: Forecast; facts: ForecastFacts; week: number; onWeek: (week: number) => void }) {
  const words = useForecastWords()
  const { t, money, day } = words
  const [all, setAll] = useState(false)
  const one = forecast.weeks[week]
  const items = forecast.items.filter((item) => weekOf(item.on, forecast.weeks) === week).sort((a, b) => a.on.localeCompare(b.on) || b.amount - a.amount)
  const tone = one.end < 0 ? "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300" : one.end < facts.reserve ? "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300" : "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300"
  const figures: [string, string, string][] = [
    ["start", money(one.start, facts.currency), "bg-muted/60"], ["in", `${one.in > 0 ? "+" : ""}${money(one.in, facts.currency)}`, "bg-muted/60"], ["out", money(one.out, facts.currency), "bg-muted/60"], ["end", money(one.end, facts.currency), tone],
  ]
  return (
    <section className={cn(PANEL, "grid content-start gap-3.5 p-4 @[760px]:p-5")} data-testid="week-card">
      <header className="flex items-center gap-2">
        <h2 className="mr-auto text-[18px] font-bold tracking-tight">{words.week(one)}</h2>
        <Button variant="outline" size="icon" className="h-11 w-11 !rounded-xl" aria-label={t("before")} disabled={week === 0} onClick={() => onWeek(week - 1)}><ArrowLeft aria-hidden /></Button>
        <Button variant="outline" size="icon" className="h-11 w-11 !rounded-xl" aria-label={t("after")} disabled={week === forecast.weeks.length - 1} onClick={() => onWeek(week + 1)}><ArrowRight aria-hidden /></Button>
      </header>
      <dl className="grid grid-cols-2 gap-2 @[620px]:grid-cols-4">
        {figures.map(([id, value, look]) => (
          <div key={id} className={cn("rounded-[14px] px-3 py-2", look)} data-testid={`week-${id}`}><dt className="text-[13px] opacity-80">{t(`week.${id}`)}</dt><dd className={cn("whitespace-nowrap text-[17px] font-bold tracking-tight tabular-nums", id === "in" && one.in > 0 && "text-emerald-700 dark:text-emerald-400")}>{value}</dd></div>
        ))}
      </dl>
      {items.length === 0 ? <p className="py-3 text-muted-foreground">{t("quiet")}</p> : (
        <ul className="grid divide-y">
          {items.slice(0, all ? items.length : SHOWN).map((item) => {
            const { who, what } = words.item(item)
            return (
              <li key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-2.5 @[620px]:grid-cols-[92px_minmax(0,1fr)_auto]" data-testid="week-item" data-source={item.source}>
                <span className="text-sm text-muted-foreground max-[620px]:col-span-2">{item.source === "sales" || item.source === "spending" ? t("allWeek") : day(item.on)}</span>
                <div>
                  {item.href ? <Link href={item.href} className="font-semibold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{who}</Link> : <b className="font-semibold">{who}</b>}
                  <span className="block text-[13.5px] leading-snug text-muted-foreground">{what}</span>
                </div>
                <b className={cn("whitespace-nowrap font-semibold tabular-nums", item.amount > 0 && "text-emerald-700 dark:text-emerald-400")}>{item.basis === "expected" && "≈ "}{item.amount > 0 && "+"}{money(item.amount, facts.currency)}</b>
              </li>
            )
          })}
        </ul>
      )}
      {!all && items.length > SHOWN && <Button variant="outline" className="h-11 justify-self-start !rounded-xl" onClick={() => setAll(true)}>{t("showAll", { count: items.length })}</Button>}
    </section>
  )
}

export function StepsCard({ facts, tried, onTry }: { facts: ForecastFacts; tried: ForecastTry; onTry: (next: ForecastTry) => void }) {
  const { t, money, day } = useForecastWords()
  const steps = stepsFor(facts)
  const isOn = (step: (typeof steps)[number]) => (step.kind === "collect" ? tried.collected.includes(step.id) : !!tried.moved[step.id])
  const press = (step: (typeof steps)[number]) => {
    if (step.kind === "collect") return onTry({ ...tried, collected: isOn(step) ? tried.collected.filter((id) => id !== step.id) : [...tried.collected, step.id] })
    const { [step.id]: was, ...rest } = tried.moved
    onTry({ ...tried, moved: was ? rest : { ...tried.moved, [step.id]: step.to! } })
  }
  return (
    <section className={cn(PANEL, "grid content-start gap-3 p-4 @[760px]:p-5")} data-testid="steps-card">
      <h2 className="text-[18px] font-bold tracking-tight">{t("steps.title")}</h2>
      {steps.length === 0 && <p className="text-muted-foreground">{t("steps.none")}</p>}
      {steps.map((step) => {
        const on = isOn(step)
        return (
          <div key={`${step.kind}:${step.id}`} data-testid={`step-${step.kind}`} className={cn("grid grid-cols-[42px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 rounded-2xl border p-3", on && "border-transparent bg-emerald-100/70 dark:bg-emerald-950/50")}>
            <span aria-hidden className={cn("grid h-[42px] w-[42px] place-items-center rounded-[13px] [&_svg]:h-5 [&_svg]:w-5", on ? "bg-emerald-700 text-white" : "bg-orange-50 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300")}>{on ? <Check /> : step.kind === "collect" ? <Phone /> : <CalendarDays />}</span>
            <p><b className="block font-semibold">{t(`steps.${step.kind}`)}</b><span className="text-[13.5px] leading-snug text-muted-foreground">{step.kind === "collect" ? t("steps.collectWhy", { who: step.who ?? step.what ?? "", sum: money(step.amount, facts.currency), days: step.days ?? 0 }) : t("steps.moveWhy", { who: step.who ?? step.what ?? "", sum: money(step.amount, facts.currency), from: day(step.from!), to: day(step.to!) })}</span></p>
            <div className="col-start-2 flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button variant="outline" data-crm-color-role="toggle" aria-pressed={on} className={cn("h-11 !rounded-xl", on && "border-foreground")} onClick={() => press(step)}>{on && <Check aria-hidden />}{t(on ? "steps.counted" : "steps.count")}</Button>
              {step.href && <Link href={step.href} className="rounded font-semibold text-orange-800 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300">{t(step.kind === "collect" ? "steps.openInvoice" : "steps.openPayment")}</Link>}
            </div>
          </div>
        )
      })}
      <div className="flex items-center gap-3 border-t pt-3">
        <p className="flex-1"><b className="block font-semibold">{t("sales.title")}</b><span className="text-[13.5px] leading-snug text-muted-foreground">{t("sales.why")}</span></p>
        <Switch checked={tried.sales} label={t("sales.title")} testId="sales-switch" onChange={() => onTry({ ...tried, sales: !tried.sales })} />
      </div>
    </section>
  )
}
