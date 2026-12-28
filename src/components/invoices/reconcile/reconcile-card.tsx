"use client"

/** One customer's act: how it stands, what is owed month by month, the difference and what explains it, every line, and the act itself. */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useParams, useSearchParams } from "next/navigation"
import { ArrowLeft, Bell, Eye, FileText, Link2, Loader2, Send } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { Button } from "@/components/ui/button"
import { keyInAddress, mayRemind, running } from "@/lib/invoices/reconcile/rules"
import type { ReconcileCard } from "@/lib/invoices/reconcile/store"
import { useInvoiceAccess } from "@/lib/invoices/use-invoice-access"
import { cn } from "@/lib/utils"
import { askInvoices, HERO, InvoiceRefused, LIGHT, PANEL, QUIET } from "../board/kit"
import { ActSheet } from "./act-sheet"
import { Gap } from "./gap"
import { copyLink, remind, sendOne, useReconcileWords, type ReconcileWords } from "./words"

const endsMonth = (day: string) => new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000).getUTCDate() === 1
const ACCENT = cn(LIGHT, "!bg-[#ff8a3d] !text-[#241811] hover:!bg-[#ff9c5a]")

export function ReconcileCardPage() {
  const words = useReconcileWords()
  const { t, refusal } = words
  const key = useParams<{ key: string }>()?.key ?? ""
  const query = useSearchParams()?.toString() ?? ""
  const { canWrite } = useInvoiceAccess()
  const [card, setCard] = useState<ReconcileCard | "none" | "failed" | null>(null)
  const [busy, setBusy] = useState(false)
  const asked = useRef(0)
  const read = useCallback(async () => {
    const mine = ++asked.current
    try {
      const next = await askInvoices<ReconcileCard>(`/api/v1/invoices/reconcile/${encodeURIComponent(key)}${query ? `?${query}` : ""}`)
      if (mine === asked.current) setCard(next)
    } catch (error) {
      if (mine === asked.current) setCard((before) => (before && typeof before === "object" ? before : error instanceof InvoiceRefused && error.status === 404 ? "none" : "failed"))
    }
  }, [key, query])
  useEffect(() => { void read() }, [read])

  if (card === null) return <div role="status" aria-label={t("loading")} className="grid gap-4"><div className="h-60 animate-pulse rounded-3xl bg-[#3b2719]/80" /><div className="h-72 animate-pulse rounded-[22px] bg-muted" /></div>
  const back = (period?: string) => <Button asChild variant="ghost" className="mr-auto h-11 !rounded-xl text-[15px]"><Link href={`/invoices?view=reconcile${period ? `&period=${period}` : ""}`} data-testid="card-back"><ArrowLeft aria-hidden />{t("card.back")}</Link></Button>
  if (typeof card === "string") return <div className="grid gap-4"><header className="flex">{back()}</header><div className="grid justify-items-center gap-4 py-16 text-center" data-testid="reconcile-card-none"><p className="text-muted-foreground">{t(card === "none" ? "card.none" : "failed")}</p>{card === "failed" && <Button variant="outline" onClick={() => void read()}>{t("again")}</Button>}</div></div>

  const run = async (work: () => Promise<unknown>, said?: string) => {
    setBusy(true)
    try { await work(); if (said) toast.success(said) } catch (error) { toast.error(refusal(error)) } finally { await read(); setBusy(false) }
  }
  const period = card.period.id
  const file = `/api/v1/invoices/reconcile/pdf?${card.sent && card.act && !card.stale && !card.outgrown ? new URLSearchParams({ act: card.act.id }) : new URLSearchParams({ key: keyInAddress(card.key), period, currency: card.currency })}`
  return (
    <div className="grid gap-4 @container" data-testid="reconcile-card">
      <header className="flex flex-wrap items-center gap-2">
        {back(period)}
        <HelpButton slug="invoices-reconcile" variant="label" />
        {card.sent && <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px]"><a href={card.sent.url} target="_blank" rel="noreferrer" data-testid="card-see"><Eye aria-hidden />{t("card.see")}</a></Button>}
        <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px]"><a href={file} data-testid="card-pdf"><FileText aria-hidden />{t("card.pdf")}</a></Button>
      </header>
      <Hero card={card} words={words} canWrite={canWrite} busy={busy} file={file}
        onSend={(again) => void run(() => sendOne(period, card, again), t("done.sentOne"))} onLink={() => void run(() => copyLink(words, period, card))} onRemind={() => void run(() => remind([card.act!.id]), t("done.reminded", { count: 1 }))} />
      <Gap card={card} words={words} canWrite={canWrite} onDone={read} />
      <div className="grid items-start gap-4 @[900px]:grid-cols-2">
        <Moves card={card} words={words} />
        <div className="@container min-w-0"><ActSheet statement={card.statement} seller={card.seller} customer={card.customer} currency={card.currency} language={card.language} agreed={card.state === "agreed" && !card.settled && !card.stale && card.act?.answeredBy && card.act.answeredAt ? { by: card.act.answeredBy, at: new Date(card.act.answeredAt).toLocaleDateString("en-CA") } : null} /></div>
      </div>
    </div>
  )
}

function Hero({ card, words, canWrite, busy, file, onSend, onLink, onRemind }: { card: ReconcileCard; words: ReconcileWords; canWrite: boolean; busy: boolean; file: string; onSend: (again: boolean) => void; onLink: () => void; onRemind: () => void }) {
  const { t, money, period, month } = words
  const [picked, setPicked] = useState<number | null>(null)
  const { months, closing, currency, act } = card
  const highest = Math.max(...months.map((value) => Math.abs(value ?? 0)), 0.01)
  const last = months.reduce<number>((at, value, index) => (value === null ? at : index), 0)
  const shown = picked ?? last
  const title = card.state === "differs" ? "card.differs" : card.state === "agreed" ? (card.settled ? "card.settled" : "card.agreed") : card.state === "waiting" ? "card.waiting" : "card.ready"
  const icon = (one: React.ReactNode) => (busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : one)
  const send = (label: string, again: boolean, main = true) => card.email && <button type="button" disabled={busy} className={cn(main ? ACCENT : QUIET, "max-[480px]:w-full")} data-testid="card-send" onClick={() => onSend(again)}>{icon(<Send aria-hidden />)}{label}</button>
  const link = <button type="button" disabled={busy} className={cn(card.email ? QUIET : LIGHT, "max-[480px]:w-full")} data-testid="card-link" onClick={onLink}><Link2 aria-hidden />{t("card.copy")}</button>
  const acts = !canWrite ? null
    : card.state === "none" ? <>{send(t("card.send"), false)}{link}</>
      : card.stale || card.settled ? <>{send(t("card.newAct"), true)}{card.state === "differs" && <Look label={t("card.toDifference")} />}{card.state === "waiting" && link}</>
        : card.state === "waiting" ? <>{act && mayRemind(act, new Date()) && <button type="button" disabled={busy} className={cn(ACCENT, "max-[480px]:w-full")} data-testid="card-remind" onClick={onRemind}>{icon(<Bell aria-hidden />)}{t("row.remind")}</button>}{link}</>
          : card.state === "differs" ? <Look label={t("card.toDifference")} /> : null
  return (
    <section className={HERO} data-testid="card-hero">
      <div className="grid gap-6 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,440px)] @[760px]:gap-8 @[760px]:p-6 @[1010px]:p-7">
        <div className="grid content-center justify-items-start gap-2">
          <p className="text-[#dcc9ba] [overflow-wrap:anywhere]">{card.customer}, {period(card.period)}</p>
          <h1 className="text-[28px] font-bold leading-tight tracking-[-0.03em] [text-wrap:balance] @[760px]:text-[34px]" data-testid="card-title">{t(title)}</h1>
          <p className="text-[#dcc9ba]">{closing === 0 ? t("card.even") : t.rich(closing > 0 ? "card.owes" : "card.owed", { sum: money(Math.abs(closing), currency), b: (text) => <b className="font-semibold text-[#fff8f2]">{text}</b> })}</p>
          {card.sent && card.stale && !card.settled && <p className="text-[#ffd08a]" data-testid="card-stale">{t.rich("card.stale", { sum: money(card.sent.closing, currency), b: (text) => <b className="font-semibold">{text}</b> })}</p>}
          <div className="mt-2.5 flex w-full flex-wrap gap-2.5">{acts}{card.state === "agreed" && !card.settled && !card.stale && <a href={file} className={cn(QUIET, "max-[480px]:w-full")} data-testid="card-signed"><FileText aria-hidden />{t("card.signed")}</a>}</div>
        </div>
        <div className="grid content-end gap-2">
          <p className="text-[#dcc9ba]">{t("card.months")}</p>
          <div role="group" aria-label={t("card.months")} className="grid grid-cols-12 items-end gap-[3px] @[480px]:gap-1.5">
            {months.map((value, index) => (
              <button key={index} type="button" disabled={value === null} aria-pressed={shown === index} aria-label={`${month(index, "long")}: ${value === null ? "—" : money(value, currency)}`} data-testid={`month-${index + 1}`} onClick={() => setPicked(index)}
                className="grid min-h-11 content-end justify-items-center gap-1 rounded-lg pt-1 text-[12px] font-semibold text-[#dcc9ba] transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f] disabled:opacity-40 disabled:hover:bg-transparent aria-pressed:text-[#fff8f2]">
                <i aria-hidden className={cn("w-full rounded-b-[3px] rounded-t-[7px] transition-[height] duration-500 motion-reduce:transition-none", shown === index ? "bg-[#ff9a4a]" : (value ?? 0) < 0 ? "bg-[#74d6a4]/60" : "bg-white/25")} style={{ height: `${value ? Math.max(6, Math.round((Math.abs(value) / highest) * 100)) : 4}px` }} />
                {month(index, "short")}
              </button>
            ))}
          </div>
          <p data-testid="month-sum"><b className="font-semibold tabular-nums">{money(months[shown] ?? 0, currency)}</b> <span className="text-[#dcc9ba]">{shown === last && !endsMonth(card.period.to) ? t("card.monthNow") : t("card.monthEnd", { month: month(shown, "long") })}</span></p>
        </div>
      </div>
    </section>
  )
}

const Look = ({ label }: { label: string }) => <button type="button" className={cn(LIGHT, "max-[480px]:w-full")} data-testid="card-look" onClick={() => document.getElementById("gap")?.scrollIntoView({ behavior: "smooth", block: "start" })}>{label}</button>

/** Lines one looks through; a year of a busy customer opens on demand. */
const SHOWN = 24
function Moves({ card, words: { t, round, short } }: { card: ReconcileCard; words: ReconcileWords }) {
  const [all, setAll] = useState(false)
  const { statement, currency } = card, left = running(statement), hidden = all ? 0 : Math.max(0, statement.lines.length - SHOWN)
  const line = "grid grid-cols-[62px_minmax(0,1fr)_auto] items-baseline gap-x-3 border-b py-2.5 last:border-0"
  const edge = (day: string, label: string, sum: number) => <li className={cn(line, "font-semibold")}><time className="whitespace-nowrap text-[13.5px] font-normal text-muted-foreground">{short(day)}</time><span>{label}</span><span className="whitespace-nowrap tabular-nums">{round(sum, currency)}</span></li>
  return (
    <section className={cn(PANEL, "min-w-0 p-4 @[760px]:p-6")} data-testid="moves">
      <h2 className="mb-1.5 text-xl font-bold tracking-tight">{t("moves.title")}</h2>
      <ol>
        {edge(statement.from, t("moves.opening"), statement.opening)}
        {hidden > 0 && <li className="border-b py-2.5"><Button variant="outline" className="h-10 !rounded-xl" onClick={() => setAll(true)}>{t("moves.more", { count: statement.lines.length })}</Button></li>}
        {statement.lines.map((move, index) => index < hidden ? null : (
          <li key={move.id} className={line} data-testid="move">
            <time className="whitespace-nowrap text-[13.5px] text-muted-foreground">{short(move.day)}</time>
            <span className="min-w-0">
              <b className="block font-semibold leading-snug [overflow-wrap:anywhere]">{move.kind === "invoice" ? <Link href={`/invoices/${move.id}`} className="rounded hover:underline hover:underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("moves.invoice", { number: move.number ?? "" })}</Link> : t(`moves.${move.kind}`)}</b>
              <span className="block text-[13.5px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{move.kind === "payment" && move.number ? `${t("moves.of", { number: move.number })}, ` : ""}{t("moves.balance", { sum: round(left[index], currency) })}</span>
            </span>
            <span className={cn("whitespace-nowrap font-semibold tabular-nums", move.kind !== "invoice" && "text-emerald-800 dark:text-emerald-300")}>{move.kind === "invoice" ? "+" : "−"}{round(move.amount, currency)}</span>
          </li>
        ))}
        {edge(statement.to, t("moves.closing"), statement.closing)}
      </ol>
    </section>
  )
}
