"use client"

/**
 * «Pul proqnozu» (owner 2026-12-27, docs/mockups/owner-money — «Давай, строй»): will the money last the next thirteen
 * weeks, which week is the thinnest, and what could be done about it. Every figure is laid out here from what the server
 * read (lib/finance/forecast/weeks), so a press answers at once; nothing pressed here pays or moves anything.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { CircleHelp, Landmark, Minus, Plus, Send } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { HERO, LIGHT, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { useFinanceAccess } from "@/lib/finance/hooks"
import { forecastOf, isStale, NOTHING_TRIED, RESERVE_STEP, type ForecastFacts, type ForecastTry } from "@/lib/finance/forecast/weeks"
import { getCurrencySymbol } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { FORECAST_API, useForecastWords } from "./kit"
import { StepsCard, WeekCard } from "./week-view"
import { WeeksChart } from "./weeks-chart"
import { WhatIf } from "./what-if"

const VIEWS = ["weeks", "plan"] as const

export function ForecastPage() {
  const words = useForecastWords()
  const { t, money, day } = words
  const params = useSearchParams()
  const { canWrite } = useFinanceAccess()
  const view = params?.get("view") === "plan" ? "plan" : "weeks"
  const currency = params?.get("currency") ?? ""
  const go = (next: Record<string, string | null>) => {
    const query = new URLSearchParams(window.location.search)
    for (const [key, value] of Object.entries(next)) if (value) query.set(key, value); else query.delete(key)
    window.history.pushState(null, "", `/finance/forecast${query.size > 0 ? `?${query}` : ""}`)
  }
  const [facts, setFacts] = useState<ForecastFacts | null>(null)
  const [failed, setFailed] = useState(false)
  const [tried, setTried] = useState<ForecastTry>(NOTHING_TRIED)
  const [picked, setPicked] = useState<number | null>(null)
  const [guide, setGuide] = useState(false)

  const latest = useRef(0)
  const read = useCallback(async () => {
    const mine = ++latest.current
    try {
      const response = await fetch(`${FORECAST_API}${currency ? `?currency=${encodeURIComponent(currency)}` : ""}`)
      if (!response.ok) throw new Error(String(response.status))
      const { data } = await response.json() as { data: ForecastFacts }
      if (mine === latest.current) { setFacts(data); setFailed(false); setTried(NOTHING_TRIED); setPicked(null) }
    } catch { if (mine === latest.current) setFailed(true) }
  }, [currency])
  useEffect(() => { void read() }, [read])

  // The reserve moves on the screen at once and is written when the pressing stops.
  const saving = useRef<{ timer: ReturnType<typeof setTimeout>; before: number } | null>(null)
  const setReserve = (reserve: number) => {
    if (!facts) return
    const before = saving.current?.before ?? facts.reserve
    if (saving.current) clearTimeout(saving.current.timer)
    setFacts({ ...facts, reserve })
    saving.current = { before, timer: setTimeout(async () => {
      saving.current = null
      const response = await fetch(FORECAST_API, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reserve }) }).catch(() => null)
      if (!response?.ok) { toast.error(t("reserveFailed")); setFacts((now) => (now ? { ...now, reserve: before } : now)) }
    }, 600) }
  }

  const forecast = facts ? forecastOf(facts, tried) : null
  const lowest = forecast ? forecast.weeks[forecast.lowest] : null
  const week = picked ?? forecast?.lowest ?? 0
  const sum = (amount: number) => money(amount, facts?.currency ?? "AZN")
  const strong = (text: React.ReactNode) => <b className="whitespace-nowrap font-semibold text-[#fff8f2]">{text}</b>
  const round = "grid h-9 w-9 place-items-center rounded-[10px] border border-white/30 text-[#fff8f2] transition-colors hover:border-white/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f] disabled:opacity-40 [&_svg]:h-4 [&_svg]:w-4"

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @container" data-testid="cash-forecast">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto flex items-center gap-2 text-2xl font-bold tracking-tight @max-[720px]:basis-full">{t("title")}<HelpButton slug="finance-forecast" variant="label" /></h1>
        {facts && facts.currencies.length > 1 && (
          <div role="group" aria-label={t("currency")} className="inline-flex gap-1 rounded-[13px] bg-[#e4e1de] p-1 dark:bg-muted">{facts.currencies.map((code) => (
            <button key={code} type="button" data-crm-color-role="toggle" data-testid={`currency-${code}`} aria-pressed={facts.currency === code} aria-label={code} onClick={() => go({ currency: code })} className={cn("min-h-9 min-w-10 rounded-[10px] px-3 text-[14.5px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", facts.currency === code ? "bg-card text-foreground shadow-sm dark:bg-white/15" : "text-muted-foreground hover:text-foreground")}>{getCurrencySymbol(code)}</button>
          ))}</div>
        )}
        <Button variant="ghost" className="h-11 !rounded-xl text-[15px]" aria-expanded={guide} data-testid="forecast-guide" onClick={() => setGuide(!guide)}><CircleHelp aria-hidden />{t("guide.name")}</Button>
        <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px]"><Link href="/finance/forecast/letter" data-testid="to-letter"><Send aria-hidden />{t("toLetter")}</Link></Button>
      </header>
      {guide && <section className={cn(PANEL, "grid gap-x-8 gap-y-3 p-5 @[760px]:grid-cols-3")} data-testid="forecast-guide-text">{["bank", "documents", "debts"].map((step) => <p key={step} className="text-[15px]"><b className="block font-semibold">{t(`guide.${step}`)}</b><span className="text-muted-foreground">{t(`guide.${step}Text`)}</span></p>)}</section>}

      {failed && <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t("failed")}<Button variant="outline" size="sm" onClick={() => void read()}>{t("again")}</Button></p>}
      {!facts && !failed && <div role="status" aria-label={t("loading")} className="grid gap-4"><div className="h-[420px] animate-pulse rounded-3xl bg-[#3b2719]/80" /><div className="h-80 animate-pulse rounded-[22px] bg-muted" /></div>}

      {facts && !forecast && (
        <section className={HERO} data-testid="forecast-no-bank"><div className="grid justify-items-start gap-3 p-5 @[760px]:p-8">
          <h2 className="text-[28px] font-bold leading-tight tracking-tight">{t("noBank.title")}</h2>
          <p className="max-w-[60ch] text-[#dcc9ba]">{t("noBank.why")}</p>
          <Link href="/finance/bank" className={cn(LIGHT, "mt-1")}><Landmark aria-hidden />{t("noBank.go")}</Link>
        </div></section>
      )}

      {facts && forecast && lowest && <>
        <section className={cn(HERO, "grid gap-3 py-5 @[760px]:py-6")} data-testid="forecast-hero" data-state={forecast.state}>
          <div className="grid items-center gap-5 px-4 @[760px]:px-7 @[860px]:grid-cols-[minmax(0,1fr)_auto] @[860px]:gap-8">
            <div className="grid gap-1.5">
              <p className="text-[#dcc9ba]">{t(`hero.${forecast.state}Over`, { week: words.week(lowest) })}</p>
              <strong className="text-[28px] font-bold leading-[1.15] tracking-tight [text-wrap:balance] @[760px]:text-[34px]" data-testid="forecast-headline">{forecast.state === "short" ? t("hero.short", { sum: sum(-lowest.end) }) : forecast.state === "low" ? t("hero.low", { sum: sum(lowest.end) }) : t("hero.enough")}</strong>
              <p className="max-w-[62ch] text-[#dcc9ba]">
                {forecast.state === "enough" ? t.rich("hero.enoughText", { sum: sum(lowest.end), week: words.week(lowest), b: strong }) : t("hero.act")}
                {forecast.short >= 0 && forecast.short !== forecast.lowest && <> {t.rich("hero.first", { day: day(forecast.weeks[forecast.short].from), b: strong })}</>}
              </p>
            </div>
            <dl className="flex gap-7 border-t border-white/15 pt-3.5 @[860px]:border-l @[860px]:border-t-0 @[860px]:pl-7 @[860px]:pt-0">
              <div><dt className="text-sm text-[#dcc9ba]">{t("hero.now")}</dt><dd className="whitespace-nowrap text-xl font-bold tracking-tight tabular-nums @[760px]:text-[25px]" data-testid="forecast-cash">{sum(facts.cash!)}</dd><dd className="text-[13px] text-[#dcc9ba]">{facts.on && t("hero.statement", { day: day(facts.on) })}</dd></div>
              <div><dt className="text-sm text-[#dcc9ba]">{t("hero.later")}</dt><dd className="whitespace-nowrap text-xl font-bold tracking-tight tabular-nums @[760px]:text-[25px]">{sum(forecast.weeks[12].end)}</dd><dd className="text-[13px] text-[#dcc9ba]">{day(forecast.weeks[12].to)}</dd></div>
            </dl>
          </div>
          {isStale(facts) && <p className="mx-4 rounded-[13px] bg-[#7a4a00] px-3.5 py-2 text-[14.5px] font-semibold @[760px]:mx-7" data-testid="forecast-stale">{t("stale", { day: day(facts.on!) })} <Link href="/finance/bank" className="underline underline-offset-4">{t("upload")}</Link></p>}
          <WeeksChart forecast={forecast} cash={facts.cash!} reserve={facts.reserve} currency={facts.currency} week={week} onWeek={setPicked} />
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 text-[13.5px] text-[#dcc9ba] @[760px]:px-7">
            {([["#7fd0a4", "enough"], ...(facts.reserve > 0 ? [["#ffb84d", "low"]] : []), ["#e8503c", "short"]] as [string, string][]).map(([colour, id]) => <span key={id}><i aria-hidden className="mr-2 inline-block h-3 w-3 rounded align-[-1px]" style={{ background: colour }} />{t(`legend.${id}`)}</span>)}
            <span className="flex items-center gap-2.5 @[760px]:ml-auto">{t("reserve")}
              {canWrite && <button type="button" className={round} aria-label={t("reserveLess")} data-testid="reserve-less" disabled={facts.reserve <= 0} onClick={() => setReserve(Math.max(0, facts.reserve - RESERVE_STEP))}><Minus aria-hidden /></button>}
              <b className="min-w-[74px] text-center font-semibold tabular-nums text-[#fff8f2]" data-testid="reserve">{sum(facts.reserve)}</b>
              {canWrite && <button type="button" className={round} aria-label={t("reserveMore")} data-testid="reserve-more" onClick={() => setReserve(facts.reserve + RESERVE_STEP)}><Plus aria-hidden /></button>}
            </span>
          </div>
        </section>
        {(facts.unknown.length > 0 || facts.undated.count > 0) && <p className="px-1 text-sm text-muted-foreground" data-testid="forecast-left-out">{facts.unknown.length > 0 && t("leftOut.accounts", { names: facts.unknown.join(", ") })} {facts.undated.count > 0 && t("leftOut.undated", { count: facts.undated.count, sum: sum(facts.undated.amount) })}</p>}
        <div role="tablist" aria-label={t("title")} className="inline-flex gap-1 justify-self-start rounded-[13px] bg-[#e4e1de] p-1 max-[640px]:w-full dark:bg-muted">
          {VIEWS.map((id) => <button key={id} type="button" role="tab" data-crm-color-role="toggle" data-testid={`view-${id}`} aria-selected={view === id} onClick={() => go({ view: id === "weeks" ? null : id })} className={cn("min-h-10 flex-auto whitespace-nowrap rounded-[10px] px-4 text-[14.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", view === id ? "bg-card text-foreground shadow-sm dark:bg-white/15" : "text-muted-foreground hover:text-foreground")}>{t(`view.${id}`)}</button>)}
        </div>
        {/* What was typed into a plan outlives a look at the weeks. */}
        <div className={cn("grid gap-4 @[960px]:grid-cols-[minmax(0,1.62fr)_minmax(0,1fr)]", view !== "weeks" && "hidden")}>
          <WeekCard key={week} forecast={forecast} facts={facts} week={week} onWeek={setPicked} />
          <StepsCard facts={facts} tried={tried} onTry={(next) => { setPicked(week); setTried(next) }} />
        </div>
        <div className={cn("grid gap-3", view !== "plan" && "hidden")}><WhatIf facts={facts} forecast={forecast} /></div>
      </>}
    </div>
  )
}
