"use client"

/**
 * «Üzləşmə» (owner 2026-12-28, docs/mockups/customer-reconciliation — «Давай, строй»): does every customer see the same
 * debt? The ring says how many do, one press sends the act to the rest, and whoever does not agree stands first — with the
 * way to what explains it.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Bell, Link2, Loader2, Search, Send } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { foldText as fold } from "@/lib/finance/money/money"
import { keyInAddress, mayRemind, type ActState } from "@/lib/invoices/reconcile/rules"
import type { ReconcileRow } from "@/lib/invoices/reconcile/rows"
import type { ReconcileAnswer } from "@/lib/invoices/reconcile/store"
import { cn } from "@/lib/utils"
import { askInvoices, Face, FIELD, HERO, LIGHT, PANEL, QUIET } from "../board/kit"
import { StateRing } from "./ring"
import { SendPanel } from "./send-panel"
import { copyLink, inParts, remind, sendOne, useReconcileWords, type ReconcileWords } from "./words"

const STEP = 40
export const cardAddress = (row: Pick<ReconcileRow, "key" | "currency">, period: string) => `/invoices/reconcile/${keyInAddress(row.key)}?period=${period}&currency=${row.currency}`

export function ReconcileBoard({ canWrite, tabs }: { canWrite: boolean; tabs: React.ReactNode }) {
  const words = useReconcileWords()
  const { t, refusal } = words
  const params = useSearchParams()
  const period = params?.get("period") ?? null
  const [answer, setAnswer] = useState<ReconcileAnswer | null>(null)
  const [failed, setFailed] = useState(false)
  const [state, setState] = useState<ActState | null>(null)
  const [search, setSearch] = useState("")
  const [take, setTake] = useState(STEP)
  const [sending, setSending] = useState(false)
  const [reminding, setReminding] = useState(false)
  const asked = useRef(0)
  const read = useCallback(async () => {
    const mine = ++asked.current
    try {
      const next = await askInvoices<ReconcileAnswer>(`/api/v1/invoices/reconcile${period ? `?period=${encodeURIComponent(period)}` : ""}`)
      if (mine === asked.current) { setAnswer(next); setFailed(false) }
    } catch { if (mine === asked.current) setFailed(true) }
  }, [period])
  useEffect(() => { void read() }, [read])

  if (!answer) {
    return <>
      {failed ? <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t("failed")}<Button variant="outline" size="sm" onClick={() => void read()}>{t("again")}</Button></p>
        : <div role="status" aria-label={t("loading")} className="h-64 animate-pulse rounded-3xl bg-[#3b2719]/80" />}
      {tabs}
    </>
  }
  if (answer.books) {
    return <>
      {tabs}
      <section className={cn(PANEL, "grid justify-items-start gap-2 p-6")} data-testid="reconcile-books">
        <h2 className="text-xl font-bold tracking-tight">{t("books.title")}</h2>
        <p className="max-w-[60ch] text-muted-foreground">{t("books.text")}</p>
        <Button asChild variant="outline" className="mt-1 h-11 !rounded-xl"><Link href="/accounting/reconciliations">{t("books.open")}</Link></Button>
      </section>
    </>
  }

  const now = new Date()
  const silent = answer.rows.filter((row) => row.state === "waiting" && row.act && mayRemind(row.act, now))
  const word = fold(search.trim())
  const rows = answer.rows.filter((row) => (!state || row.state === state) && (!word || fold(`${row.customer} ${row.email ?? ""}`).includes(word)))
  const pick = (id: string) => {
    const query = new URLSearchParams(params?.toString())
    query.set("period", id)
    window.history.pushState(null, "", `/invoices?${query}`)
    setState(null); setTake(STEP); setSending(false)
  }
  const remindAll = async () => {
    setReminding(true)
    let sent = 0
    try {
      await inParts(silent.map((row) => row.act!.id), async (ids) => { sent += (await remind(ids)).sent; return true })
      toast.success(sent > 0 ? t("done.reminded", { count: sent }) : t("done.remindedNone"))
    } catch (error) { toast.error(refusal(error)) }
    setReminding(false)
    void read()
  }
  return (
    <>
      <Hero answer={answer} words={words} canWrite={canWrite} state={state} silent={silent.length} sending={sending} reminding={reminding}
        onPeriod={pick} onState={(id) => { setState(state === id ? null : id); setTake(STEP) }} onSending={setSending} onRemind={() => void remindAll()} onDone={(left) => { if (!left) setSending(false); void read() }} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        {tabs}
        {state && <Button variant="outline" className="h-11 !rounded-xl" data-testid="state-all" onClick={() => setState(null)}>{t("showAll")}</Button>}
        {answer.rows.length > 5 && (
          <label className={cn(FIELD, "ml-auto flex items-center gap-2 py-0 focus-within:ring-2 focus-within:ring-ring @[760px]:max-w-[270px]")}>
            <Search className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden />
            <input value={search} onChange={(event) => { setSearch(event.target.value); setTake(STEP) }} data-testid="reconcile-search" placeholder={t("search")} aria-label={t("search")} className="min-h-10 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground" />
          </label>
        )}
      </div>
      <section className={cn(PANEL, "px-1.5 py-1.5 @[760px]:px-2")} data-testid="reconcile">
        {answer.rows.length === 0 ? <p className="px-4 py-10 text-center text-muted-foreground" data-testid="reconcile-none">{t("empty")}</p>
          : rows.length === 0 ? <div className="grid justify-items-center gap-3 px-4 py-10 text-center"><p className="text-muted-foreground">{t("nothingFound")}</p><Button variant="outline" onClick={() => { setSearch(""); setState(null) }}>{t("showAll")}</Button></div>
            : rows.slice(0, take).map((row, index) => <Row key={`${row.key}|${row.currency}`} row={row} first={index === 0} period={answer.period.id} words={words} canWrite={canWrite} onDone={() => void read()} />)}
        {rows.length > take && <div className="px-3 pb-2 pt-2"><Button variant="outline" className="h-10 !rounded-xl" onClick={() => setTake(take + 100)}>{t("more", { count: rows.length - take })}</Button></div>}
        {answer.truncated && <p className="px-4 py-3 text-sm text-muted-foreground">{t("truncated")}</p>}
      </section>
    </>
  )
}

function Hero({ answer, words, canWrite, state, silent, sending, reminding, onPeriod, onState, onSending, onRemind, onDone }: {
  answer: ReconcileAnswer; words: ReconcileWords; canWrite: boolean; state: ActState | null; silent: number; sending: boolean; reminding: boolean
  onPeriod: (id: string) => void; onState: (state: ActState) => void; onSending: (open: boolean) => void; onRemind: () => void; onDone: (left: boolean) => void
}) {
  const { t, money, day, period } = words
  const { counts, debts } = answer
  const all = answer.rows.length, left = all - counts.agreed, fresh = counts.none === all
  const unsent = answer.rows.filter((row) => row.state === "none")
  const last = day(answer.period.to)
  return (
    <section className={HERO} data-testid="reconcile-hero">
      <div className="grid items-center gap-6 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,390px)] @[760px]:gap-8 @[760px]:p-6 @[1010px]:p-7">
        <div className="grid justify-items-start gap-2">
          <div role="group" aria-label={t("period.name")} className="flex flex-wrap gap-1.5">
            {answer.periods.map((one) => <button key={one.id} type="button" data-testid={`period-${one.id}`} aria-pressed={one.id === answer.period.id} onClick={() => onPeriod(one.id)} className="min-h-11 whitespace-nowrap rounded-xl border border-white/25 px-3.5 text-[14.5px] font-semibold transition-colors hover:border-white/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f] aria-pressed:border-[#ffe3cf] aria-pressed:bg-[#ffe3cf] aria-pressed:text-[#5a2003]">{period(one)}</button>)}
          </div>
          <h2 className="mt-1.5 text-[28px] font-bold leading-tight tracking-[-0.03em] [text-wrap:balance] @[760px]:text-[34px]" data-testid="reconcile-title">{all === 0 ? t("empty") : fresh ? t("hero.start") : left > 0 ? t("hero.left", { agreed: counts.agreed, left }) : t("hero.all")}</h2>
          {all > 0 && <p className="text-[#dcc9ba]">{debts.length === 0 ? t("hero.noDebt", { day: last }) : t.rich("hero.debt", { day: last, sum: debts.map((sum) => money(sum.total, sum.currency)).join(" + "), b: (text) => <b className="font-semibold text-[#fff8f2]">{text}</b> })}</p>}
          {canWrite && !sending && (unsent.length > 0 || silent > 0) && (
            <div className="mt-2.5 flex w-full flex-wrap gap-2.5">
              {unsent.length > 0 && <button type="button" className={cn(LIGHT, "max-[480px]:w-full")} data-testid="reconcile-send" onClick={() => onSending(true)}><Send aria-hidden />{fresh ? t("hero.sendAll") : t("hero.sendRest", { count: unsent.length })}</button>}
              {silent > 0 && <button type="button" disabled={reminding} className={cn(QUIET, "max-[480px]:w-full")} data-testid="reconcile-remind" onClick={onRemind}>{reminding ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Bell aria-hidden />}{t("hero.remind", { count: silent })}</button>}
            </div>
          )}
        </div>
        {all > 0 && <StateRing counts={counts} state={state} words={words} onPick={onState} />}
      </div>
      {sending && <SendPanel rows={unsent} period={answer.period.id} words={words} onClose={() => onSending(false)} onDone={onDone} />}
    </section>
  )
}

const TONE: Record<ActState, string> = { agreed: "text-emerald-800 dark:text-emerald-300", differs: "text-red-700 dark:text-red-400", waiting: "text-amber-800 dark:text-amber-300", none: "text-muted-foreground" }
const ACT = "h-11 w-full !rounded-xl px-3 text-[14.5px]"

function Row({ row, first, period, words, canWrite, onDone }: { row: ReconcileRow; first: boolean; period: string; words: ReconcileWords; canWrite: boolean; onDone: () => void }) {
  const { t, round, refusal } = words
  const [busy, setBusy] = useState(false)
  const href = cardAddress(row, period)
  const run = async (work: () => Promise<unknown>, said?: string) => {
    setBusy(true)
    try { await work(); if (said) toast.success(said) } catch (error) { toast.error(refusal(error)) } finally { setBusy(false); onDone() }
  }
  const open = <Button asChild variant="outline" className={ACT}><Link href={href} aria-label={`${t("row.open")}: ${row.customer}`}>{t("row.open")}</Link></Button>
  const act = row.state === "differs" ? <Button asChild data-crm-accent="" className={ACT}><Link href={href} data-testid="row-find">{t("row.find")}</Link></Button>
    : !canWrite || row.state === "agreed" ? open
      : row.state === "waiting" ? row.act && mayRemind(row.act, new Date()) ? <Button variant="outline" disabled={busy} className={ACT} data-testid="row-remind" onClick={() => void run(() => remind([row.act!.id]), t("done.reminded", { count: 1 }))}><Bell aria-hidden />{t("row.remind")}</Button> : open
        : row.email ? <Button variant="outline" disabled={busy} className={ACT} data-testid="row-send" onClick={() => void run(() => sendOne(period, row), t("done.sentOne"))}>{busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Send aria-hidden />}{t("row.send")}</Button>
          : <Button variant="outline" disabled={busy} className={ACT} data-testid="row-link" onClick={() => void run(() => copyLink(words, period, row))}><Link2 aria-hidden />{t("row.link")}</Button>
  return (
    <div data-testid="reconcile-row" data-key={row.key} className={cn("grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-2.5 py-3 @[860px]:grid-cols-[44px_minmax(0,1.2fr)_minmax(0,1.3fr)_130px_158px] @[860px]:gap-x-4 @[860px]:px-3.5", !first && "border-t")}>
      <Face name={row.customer} />
      <span className="min-w-0">
        <Link href={href} className="block rounded text-[15.5px] font-semibold leading-snug [overflow-wrap:anywhere] hover:underline hover:underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{row.customer}</Link>
        <span className="block text-[13.5px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{row.email ?? t("row.noEmail")}</span>
      </span>
      <span className="col-span-2 col-start-2 row-start-2 min-w-0 @[860px]:col-span-1 @[860px]:col-start-3 @[860px]:row-start-1">
        <b className={cn("block text-[14.5px] font-semibold leading-snug", TONE[row.state])} data-testid="row-state">{row.state === "agreed" ? t("one.agreed") : t(`state.${row.state}`)}</b>
        <span className="block text-[13.5px] leading-snug text-muted-foreground" data-testid="row-text">{words.row(row)}</span>
      </span>
      <span className="col-start-3 row-start-1 text-right tabular-nums @[860px]:col-start-4">
        <b className="whitespace-nowrap text-[16.5px] font-bold tracking-tight">{round(Math.abs(row.closing), row.currency)}</b>
        <span className="block text-[13px] text-muted-foreground">{t(row.closing > 0 ? "row.owes" : row.closing < 0 ? "row.owed" : "row.even")}</span>
      </span>
      <span className="col-span-2 col-start-2 row-start-3 @[480px]:max-w-[200px] @[860px]:col-span-1 @[860px]:col-start-5 @[860px]:row-start-1 @[860px]:max-w-none">{act}</span>
    </div>
  )
}
