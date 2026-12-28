"use client"

/**
 * «Hər ay» (owner 2026-12-28, docs/mockups/invoice-monthly — «Давай, строй»): what writes itself in the month ahead and on
 * which days, then every such invoice in the order of its next day — of a schedule or of a contract. A column of the band
 * leaves the invoices of its days; «Qiymətləri qaldır» opens in the band itself.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { Plus, Search, TrendingUp } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { barsOf, byMonth, cardHref, type MonthlyAnswer, type MonthlyRow } from "@/lib/invoices/monthly"
import { cn } from "@/lib/utils"
import { askInvoices, Face, FIELD, HERO, LIGHT, PANEL } from "../board/kit"
import { RaisePrices } from "./raise-prices"
import { resume, useMonthlyWords, type MonthlyWords } from "./words"

const STEP = 50
const fold = (value: string) => value.toLocaleLowerCase("az").replace(/[əıöüğşç]/g, (letter) => ({ ə: "e", ı: "i", ö: "o", ü: "u", ğ: "g", ş: "s", ç: "c" })[letter] ?? letter)

export function MonthlyBoard({ canWrite, tabs }: { canWrite: boolean; /** The tabs of «Счета»: they stand between the band and the list. */ tabs: ReactNode }) {
  const words = useMonthlyWords()
  const { t } = words
  const [answer, setAnswer] = useState<MonthlyAnswer | null>(null)
  const [failed, setFailed] = useState(false)
  const [raising, setRaising] = useState(false)
  const [picked, setPicked] = useState<{ from: string; to: string } | null>(null)
  const [search, setSearch] = useState("")
  const [take, setTake] = useState(STEP)
  const asked = useRef(0)
  const read = useCallback(async () => {
    const mine = ++asked.current
    try {
      const next = await askInvoices<MonthlyAnswer>("/api/v1/invoices/monthly")
      if (mine === asked.current) { setAnswer(next); setFailed(false) }
    } catch { if (mine === asked.current) setFailed(true) }
  }, [])
  useEffect(() => { void read() }, [read])

  if (!answer) {
    return <>
      {failed ? <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t("failed")}<Button variant="outline" size="sm" onClick={() => void read()}>{t("again")}</Button></p>
        : <div role="status" aria-label={t("loading")} className="h-56 animate-pulse rounded-3xl bg-[#3b2719]/80" />}
      {tabs}
    </>
  }
  const word = fold(search.trim())
  const rows = answer.rows.filter((row) => (!word || fold(`${row.customer ?? ""} ${row.what} ${row.contract ?? ""}`).includes(word)) && (!picked || row.days.some((day) => day >= picked.from && day <= picked.to)))
  return (
    <>
      <Hero answer={answer} words={words} canWrite={canWrite} raising={raising} picked={picked} onPick={(next) => { setPicked(next); setTake(STEP) }} onRaise={setRaising} onDone={() => { setRaising(false); void read() }} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        {tabs}
        {answer.rows.length > 5 && (
          <label className={cn(FIELD, "ml-auto flex items-center gap-2 py-0 focus-within:ring-2 focus-within:ring-ring @[760px]:max-w-[270px]")}>
            <Search className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden />
            <input value={search} onChange={(event) => { setSearch(event.target.value); setTake(STEP) }} data-testid="monthly-search" placeholder={t("search")} aria-label={t("search")} className="min-h-10 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground" />
          </label>
        )}
      </div>
      <section className={cn(PANEL, "px-1.5 py-1.5 @[760px]:px-2")} data-testid="monthly">
        {answer.rows.length === 0 ? (
          <div className="grid justify-items-center gap-3 px-4 py-10 text-center" data-testid="monthly-none"><p className="max-w-[52ch] text-muted-foreground">{t("none")}</p>{canWrite && <Button asChild variant="outline" className="h-11 !rounded-xl"><Link href="/invoices/recurring/new"><Plus aria-hidden />{t("new")}</Link></Button>}</div>
        ) : rows.length === 0 ? (
          <div className="grid justify-items-center gap-3 px-4 py-10 text-center"><p className="text-muted-foreground">{t("nothingFound")}</p><Button variant="outline" onClick={() => { setSearch(""); setPicked(null) }}>{t("showAll")}</Button></div>
        ) : rows.slice(0, take).map((row, index) => <Row key={`${row.kind}-${row.id}`} row={row} first={index === 0} words={words} canWrite={canWrite} onDone={() => void read()} />)}
        {rows.length > take && <div className="px-3 pb-2 pt-2"><Button variant="outline" className="h-10 !rounded-xl" onClick={() => setTake(take + 100)}>{t("raise.all", { count: rows.length })}</Button></div>}
      </section>
    </>
  )
}

function Hero({ answer, words, canWrite, raising, picked, onPick, onRaise, onDone }: {
  answer: MonthlyAnswer; words: MonthlyWords; canWrite: boolean; raising: boolean; picked: { from: string; to: string } | null
  onPick: (range: { from: string; to: string } | null) => void; onRaise: (open: boolean) => void; onDone: () => void
}) {
  const { t, money, round, inDay, day, during, up } = words
  const [main, ...others] = answer.sums
  if (!main) {
    return <section className={HERO} data-testid="monthly-hero"><div className="grid gap-1.5 p-5 @[760px]:p-7"><h2 className="text-[26px] font-bold leading-tight tracking-tight">{t("hero.nothing")}</h2><p className="max-w-[60ch] text-[#dcc9ba]">{t("hero.nothingText")}</p></div></section>
  }
  const bars = barsOf(main.days)
  const highest = Math.max(...bars.map((bar) => bar.amount), 0.01)
  const nearest = [...main.days].sort((a, b) => a.day.localeCompare(b.day)).find((one) => one.made < one.count)
  const mayRaise = canWrite && answer.rows.some((row) => row.kind === "schedule" && row.state === "runs" && row.amount > 0)
  return (
    <section className={HERO} data-testid="monthly-hero">
      <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,400px)] @[760px]:gap-8 @[760px]:p-6 @[1010px]:grid-cols-[minmax(0,1fr)_minmax(0,460px)] @[1010px]:p-7">
        <div className="flex flex-col items-start justify-center gap-2">
          <h2 className="font-normal text-[#dcc9ba]">{up(t("hero.title", { month: during(`${answer.month}-01`) }))}</h2>
          <strong className="whitespace-nowrap text-[38px] font-bold leading-none tracking-[-0.035em] tabular-nums @[760px]:text-[46px]" data-testid="monthly-total">{money(main.total, main.currency)}</strong>
          <p className="max-w-[56ch] text-[#dcc9ba]">
            {nearest && (nearest.day <= answer.today
              ? t("hero.today", { bills: t("bills", { count: nearest.count - nearest.made }), sum: round(nearest.amount, main.currency) })
              : t.rich("hero.next", { day: day(nearest.day), bills: t("bills", { count: nearest.count }), sum: round(nearest.amount, main.currency), b: (text) => <b className="whitespace-nowrap font-semibold text-[#fff8f2]">{text}</b> }))}
            {main.made > 0 && ` ${t("hero.made", { bills: t("bills", { count: main.made }) })}`}
            {others.map((sum) => <span key={sum.currency} data-testid="monthly-other"> {t("hero.other", { sum: money(sum.total, sum.currency) })}</span>)}
          </p>
          {mayRaise && !raising && <button type="button" className={cn(LIGHT, "mt-2 max-[480px]:w-full")} data-testid="monthly-raise" onClick={() => onRaise(true)}><TrendingUp aria-hidden />{t("hero.raise")}</button>}
        </div>
        <div role="group" aria-label={t("hero.days")} className="grid auto-cols-fr grid-flow-col items-end gap-1 @[760px]:gap-2.5">
          {bars.map((bar) => {
            const pressed = picked?.from === bar.from && picked.to === bar.to
            const done = bar.made === bar.count
            return (
              <button key={bar.from} type="button" data-testid={`monthly-day-${bar.from}`} aria-pressed={pressed} onClick={() => onPick(pressed ? null : { from: bar.from, to: bar.to })}
                className="grid justify-items-center gap-1.5 rounded-xl px-1 pb-2 pt-1.5 text-center transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f] aria-pressed:bg-white/15">
                <b className="whitespace-nowrap text-[13px] font-semibold tracking-tight tabular-nums @[1010px]:text-[15px]">{round(bar.amount, main.currency)}</b>
                <i aria-hidden className={cn("w-full max-w-[58px] rounded-b rounded-t-[10px] transition-[height] duration-500 motion-reduce:transition-none", done ? "bg-[#a98a72]" : "bg-[#ff9a4a]")} style={{ height: `${Math.round(14 + (bar.amount / highest) * 84)}px` }} />
                <span className="text-[13.5px] leading-tight">{bar.from === bar.to ? <>{Number(bar.from.slice(8))} <span className="max-[480px]:hidden">{words.monthName(bar.from)}</span></> : `${Number(bar.from.slice(8))}–${Number(bar.to.slice(8))}`}<small className="block text-[13px] text-[#dcc9ba]">{done ? t("hero.all") : t("bills", { count: bar.count })}</small></span>
                <span className="sr-only">{bar.from === bar.to ? inDay(bar.from) : ""}</span>
              </button>
            )
          })}
        </div>
      </div>
      {raising && <RaisePrices answer={answer} words={words} onClose={() => onRaise(false)} onDone={onDone} />}
    </section>
  )
}

const DOT = { ok: "", late: "text-red-700 dark:text-red-400", draft: "text-amber-800 dark:text-amber-300", quiet: "text-muted-foreground" }

function Row({ row, first, words, canWrite, onDone }: { row: MonthlyRow; first: boolean; words: MonthlyWords; canWrite: boolean; onDone: () => void }) {
  const { t, money, round, inDay, day, it, from, bill, per, refusal } = words
  const [busy, setBusy] = useState(false)
  const href = cardHref(row)
  const state = row.state === "stopped" ? t("row.stopped") : row.state === "over" ? t("row.over")
    : row.skipped ? byMonth(row) ? t("row.skipped", { day: day(row.next!), month: words.monthName(row.skipped) }) : t("row.skippedDay", { day: day(row.next!), passed: day(row.skipped) })
    : row.next! <= new Date().toLocaleDateString("en-CA") ? t("row.today") : t(row.sends ? "row.goes" : "row.waits", { day: inDay(row.next!) })
  const { last } = row
  const [tone, sub]: [keyof typeof DOT, string] = last?.group === "late" ? ["late", t("row.late", { what: bill(row, last.day), days: last.late })]
    : last?.group === "draft" ? ["draft", t("row.draft", { what: bill(row, last.day) })]
    : row.state === "stopped" ? ["quiet", t("row.stoppedText")] : row.state === "over" ? ["quiet", t("row.overText")]
    : last?.group === "paid" ? ["quiet", t("row.paid", { what: bill(row, last.day) })] : last?.group === "wait" ? ["quiet", t("row.wait", { what: bill(row, last.day) })] : ["quiet", t("row.first")]
  const goOn = async () => {
    setBusy(true)
    try { const { next, today } = await resume(row.id); toast.success(today ? t("resumedToday") : next ? t("resumed", { day: day(next) }) : t("until.done")); onDone() } catch (error) { toast.error(refusal(error)) } finally { setBusy(false) }
  }
  return (
    <div data-testid="monthly-row" data-key={row.id} className={cn("grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-2.5 py-3 @[860px]:grid-cols-[44px_minmax(0,1.35fr)_minmax(0,1.25fr)_140px_138px] @[860px]:gap-x-4 @[860px]:px-3.5", !first && "border-t")}>
      <Face name={row.customer ?? row.what} />
      <span className="min-w-0">
        <Link href={href} className="block rounded text-[15.5px] font-semibold leading-snug [overflow-wrap:anywhere] hover:underline hover:underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{row.customer ?? t("noCustomer")}</Link>
        <span className="block text-[13.5px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{row.contract ? `${t("contractNumber", { number: row.contract })}, ${row.what}` : row.what}</span>
      </span>
      <span className="col-span-2 col-start-2 row-start-2 min-w-0 pr-1 max-[859px]:col-span-1 @[860px]:col-span-1 @[860px]:col-start-3 @[860px]:row-start-1">
        <b className={cn("block text-[14.5px] font-semibold leading-snug", row.state !== "runs" && "text-muted-foreground")} data-testid="monthly-state">{state}</b>
        <span className={cn("block text-[13.5px] leading-snug", DOT[tone])} data-testid="monthly-last">{sub}</span>
      </span>
      <span className="col-start-3 row-start-1 text-right tabular-nums @[860px]:col-start-4">
        <b className="whitespace-nowrap text-[16.5px] font-bold tracking-tight">{money(row.amount, row.currency)}</b>
        <span className="block text-[13px] text-muted-foreground" data-testid="monthly-per">{row.change ? t("row.change", { month: from(row.change.from), sum: round(row.change.amount, row.currency) }) : per(row)}</span>
      </span>
      <span className="col-start-3 row-start-2 self-end justify-self-end @[860px]:col-start-5 @[860px]:row-start-1 @[860px]:self-center @[860px]:justify-self-stretch">
        {row.state === "stopped" && canWrite && row.kind === "schedule"
          ? <Button variant="outline" disabled={busy} className="h-11 w-full !rounded-xl px-3.5 text-[14.5px]" data-testid="monthly-resume" onClick={() => void goOn()}>{t("row.resume")}</Button>
          : <Button asChild variant="outline" className="h-11 w-full !rounded-xl px-3.5 text-[14.5px]"><Link href={href} data-testid="monthly-open" aria-label={`${t("row.open")}: ${row.customer ?? row.what}`}>{t("row.open")}</Link></Button>}
      </span>
      {row.skipped && <span className="sr-only">{it(row.skipped)}</span>}
    </div>
  )
}
