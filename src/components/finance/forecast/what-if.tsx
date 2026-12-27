"use client"

/** «Nə olar, əgər…»: a branch, a loan or an employee over the same weeks, three times. Writes nothing. */
import { useState } from "react"
import { Choice, FIELD, HERO, Labelled, PANEL } from "@/components/invoices/board/kit"
import type { Forecast, ForecastFacts } from "@/lib/finance/forecast/weeks"
import { loanPayment, PLAN_KINDS, planCases, planStarts, type PlanInput, type PlanKind } from "@/lib/finance/forecast/what-if"
import { cents } from "@/lib/finance/open-items"
import { typedNumber } from "@/lib/clm/contract-documents"
import { cn } from "@/lib/utils"
import { useForecastWords } from "./kit"

type Field = "once" | "monthly" | "brings" | "rate" | "months"
const FIELDS: Record<PlanKind, readonly Field[]> = { branch: ["once", "monthly", "brings"], loan: ["once", "rate", "months", "brings"], hire: ["once", "monthly", "brings"] }
const START: Record<PlanKind, Record<Field, string>> = {
  branch: { once: "", monthly: "", brings: "", rate: "", months: "" },
  loan: { once: "", monthly: "", brings: "", rate: "", months: "12" },
  hire: { once: "", monthly: "", brings: "", rate: "", months: "" },
}
const LINE = { good: "#7fd0a4", usual: "#ffe3cf", bad: "#ff7d67" }

export function WhatIf({ facts, forecast }: { facts: ForecastFacts; forecast: Forecast }) {
  const words = useForecastWords()
  const { t, money, day } = words
  const [kind, setKind] = useState<PlanKind>("branch")
  const [typed, setTyped] = useState(START)
  const starts = planStarts(facts.today)
  const [start, setStart] = useState(starts[0])
  // Empty is nothing yet; what is no number (NaN) is said at its field.
  const value = (field: Field) => typedNumber(typed[kind][field]) || 0
  const wrong = (field: Field) => Number.isNaN(typedNumber(typed[kind][field]))
  const input: PlanInput = { kind, start, once: value("once"), monthly: value("monthly"), brings: value("brings"), rate: value("rate"), months: Math.max(1, Math.round(value("months"))) }
  const ready = !FIELDS[kind].some(wrong) && (kind === "loan" ? input.once > 0 : input.once + input.monthly > 0)
  const cases = ready ? planCases(forecast.weeks, input) : null
  const sum = (amount: number) => money(amount, facts.currency)
  const usual = cases?.[1]
  const payment = kind === "loan" && ready ? loanPayment(input.once, input.rate, input.months) : 0
  const low = Math.min(0, ...(cases ?? []).flatMap((one) => one.ends))
  const high = Math.max(1, ...(cases ?? []).flatMap((one) => one.ends))
  const y = (end: number) => 200 - ((end - low) / (high - low)) * 190 - 5
  const headline = !usual ? "" : usual.net <= 0 ? t("plan.never") : kind === "loan" ? t("plan.monthly", { sum: sum(usual.net) }) : t("plan.back", { months: usual.back! })
  return (
    <>
      <div className="grid gap-4 @[960px]:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        <section className={cn(PANEL, "grid content-start gap-4 p-4 @[760px]:p-5")}>
          <h2 className="text-[18px] font-bold tracking-tight">{t("plan.title")}</h2>
          <Choice label={t("plan.title")} options={PLAN_KINDS.map((id) => ({ id, label: t(`plan.kind.${id}`) }))} value={kind} onChange={setKind} />
          <div className="grid gap-1.5"><span className="text-sm font-medium text-muted-foreground">{t("plan.when")}</span><Choice label={t("plan.when")} options={starts.map((id) => ({ id, label: day(id) }))} value={start} onChange={setStart} /></div>
          <div className="grid gap-4 @[480px]:grid-cols-2">
            {FIELDS[kind].map((field) => (
              <Labelled key={field} htmlFor={`plan-${field}`} label={t(`plan.field.${kind}.${field}`)} problem={wrong(field) ? t("plan.number") : null}>
                <div className="relative">
                  <input id={`plan-${field}`} data-testid={`plan-${field}`} inputMode="decimal" autoComplete="off" value={typed[kind][field]} onChange={(event) => setTyped({ ...typed, [kind]: { ...typed[kind], [field]: event.target.value } })} className={cn(FIELD, "pr-14 font-semibold")} />
                  <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-muted-foreground">{field === "rate" ? "%" : field === "months" ? t("plan.months") : facts.currency}</span>
                </div>
              </Labelled>
            ))}
          </div>
          {payment > 0 && <p className="rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3 dark:border-orange-500/40 dark:bg-orange-500/10" data-testid="loan-payment"><b className="block font-semibold">{t("plan.payment", { sum: sum(payment) })}</b><span className="text-[13.5px] text-muted-foreground">{t("plan.interest", { sum: sum(cents(payment * input.months - input.once)) })}</span></p>}
          {kind !== "loan" && <p className="text-sm text-muted-foreground">{t("plan.secondMonth")}</p>}
        </section>
        <section className={cn(HERO, "grid content-start gap-3.5 p-4 @[760px]:p-6")} data-testid="plan-answer" aria-live="polite">
          {!cases || !usual ? <div className="grid min-h-[220px] content-center gap-1.5"><h2 className="text-[26px] font-bold leading-tight tracking-tight">{t("plan.empty")}</h2><p className="text-[#dcc9ba]">{t("plan.emptyWhy")}</p></div> : <>
            <div className="grid gap-1">
              <p className="text-[#dcc9ba]">{t("plan.usual")}</p>
              <strong className="text-[28px] font-bold leading-tight tracking-tight [text-wrap:balance] @[760px]:text-[32px]" data-testid="plan-headline">{headline}</strong>
              <p className="text-[#dcc9ba]" data-testid="plan-risk">
                {usual.shortWeek >= 0 ? t("plan.short", { day: day(forecast.weeks[usual.shortWeek].from), sum: sum(-usual.low) }) : cases[2].shortWeek >= 0 ? t("plan.badShort", { day: day(forecast.weeks[cases[2].shortWeek].from), sum: sum(-cases[2].low) }) : t("plan.enough")}
                {usual.shortWeek >= 0 && forecast.state === "short" && ` ${t("plan.already", { sum: sum(-forecast.weeks[forecast.lowest].end) })}`}
              </p>
            </div>
            <div>
              <svg viewBox="0 0 1000 200" preserveAspectRatio="none" role="img" aria-label={t("plan.chart")} className="block h-[190px] w-full">
                <path d={`M0 ${y(0)}H1000`} stroke="#ffffff66" strokeWidth="2" vectorEffect="non-scaling-stroke" />
                {cases.map((one) => <polyline key={one.id} points={one.ends.map((end, index) => `${(index * 1000) / (one.ends.length - 1)},${y(end).toFixed(1)}`).join(" ")} fill="none" stroke={LINE[one.id]} strokeWidth="3.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />)}
              </svg>
              <p className="flex justify-between gap-3 text-[13px] text-[#dcc9ba]"><span>{day(forecast.weeks[0].from)}</span><span>{t("plan.zero")}</span><span>{day(forecast.weeks[forecast.weeks.length - 1].to)}</span></p>
            </div>
            <ul className="grid gap-2.5 @[620px]:grid-cols-3">
              {cases.map((one) => (
                <li key={one.id} className="grid gap-0.5 rounded-2xl bg-white/[0.08] px-3.5 py-3" data-testid={`case-${one.id}`}>
                  <span className="text-[13px] text-[#dcc9ba]"><i aria-hidden className="mr-2 inline-block h-1 w-3.5 rounded-full align-[3px]" style={{ background: LINE[one.id] }} />{t(`plan.case.${one.id}`, { percent: Math.round(one.share * 100) })}</span>
                  <b className="text-[15.5px] font-semibold leading-snug">{t("plan.year", { sum: `${one.year > 0 ? "+" : ""}${sum(one.year)}` })}</b>
                  <span className="text-sm text-[#dcc9ba]">{one.net <= 0 ? t("plan.never") : kind === "loan" ? t("plan.monthly", { sum: sum(one.net) }) : t("plan.back", { months: one.back! })}</span>
                </li>
              ))}
            </ul>
          </>}
        </section>
      </div>
      <p className="px-1 text-sm text-muted-foreground">{t("plan.nothingWritten")}</p>
    </>
  )
}
