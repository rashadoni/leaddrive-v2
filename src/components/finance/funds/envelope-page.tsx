"use client"

/** One envelope: whether it will be enough, how it filled, what puts money into it by itself, and what moved. */
import { useState } from "react"
import Link from "next/link"
import { ArrowDown, ArrowLeft, ArrowUp, Loader2, Pencil } from "lucide-react"
import { toast } from "sonner"
import { useRouter } from "next/navigation"
import { HERO, LIGHT, PANEL, QUIET } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { addedBy, paint, stateOf } from "@/lib/finance/envelopes/plan"
import type { EnvelopeCard } from "@/lib/finance/envelopes/types"
import { useFinanceAccess } from "@/lib/finance/hooks"
import { cents } from "@/lib/finance/open-items"
import { cn } from "@/lib/utils"
import { Switch } from "../forecast/kit"
import { EnvelopeAsks } from "./asks"
import { Fill } from "./envelope-tile"
import { askFunds, Bars, FUNDS_PATH, KindIcon, useEnvelopeWords, useFunds, type Bar } from "./kit"
import { MoveForm, type Direction } from "./move-form"
import { Moves } from "./moves"

export function EnvelopePage({ id }: { id: string }) {
  const { t } = useEnvelopeWords()
  const { data, failed, read } = useFunds<EnvelopeCard>(`/${encodeURIComponent(id)}`)
  const { canWrite, canDelete } = useFinanceAccess()
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @container" data-testid="envelope-page">
      <header className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" className="mr-auto h-11 !rounded-xl px-3 text-[15px]"><Link href={FUNDS_PATH} data-testid="envelope-back"><ArrowLeft aria-hidden />{t("title")}</Link></Button>
        {canWrite && data?.open && <Button asChild variant="outline" className="h-11 !rounded-xl px-4 text-[15px]"><Link href={`${FUNDS_PATH}/${id}/edit`} data-testid="envelope-edit"><Pencil aria-hidden />{t("edit")}</Link></Button>}
      </header>
      {failed && !data && <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t(failed === "missing" ? "refused.NOT_FOUND" : "failed")}{failed === "failed" && <Button variant="outline" size="sm" onClick={() => void read()}>{t("again")}</Button>}</p>}
      {!data && !failed && <div role="status" aria-label={t("loading")} className="grid gap-4"><div className="h-56 animate-pulse rounded-3xl bg-[#3b2719]/80" /><div className="h-80 animate-pulse rounded-[22px] bg-muted" /></div>}
      {data && <Card data={data} canWrite={canWrite && data.open} canDelete={canDelete && data.open} onDone={() => void read()} />}
    </div>
  )
}

function Card({ data, canWrite, canDelete, onDone }: { data: EnvelopeCard; canWrite: boolean; canDelete: boolean; onDone: () => void }) {
  const words = useEnvelopeWords()
  const { t, money: exact, round, by, day, month, monthIn } = words
  const { envelope, today, pace } = data
  const { currency, sum, goal, due } = envelope
  const [form, setForm] = useState<Direction | null>(null)
  const colour = paint([envelope]).get(envelope.id)!
  const state = stateOf(envelope, pace.perDay, today)
  const said = words.state(envelope, state)
  const missing = data.open ? state.missing : 0
  const paid = data.open && state.id === "paid"
  const bars: Bar[] = [
    ...data.past.map((one) => ({ key: one.on, label: month(one.on), short: words.monthShort(one.on), sum: one.sum, colour })),
    { key: "today", label: t("today"), sum, colour },
    ...(data.open && !paid && due && due > today ? [{ key: due, label: t("card.about", { day: day(due) }), short: `≈ ${Number(due.slice(8, 10))} ${words.monthShort(due)}`, sum: cents(sum + addedBy(envelope.rules, pace.perDay, today, due)), colour, pale: true }] : []),
  ]
  return (
    <>
      <section className={HERO} data-testid="envelope-hero" data-state={data.open ? state.id : "closed"}>
        <div className="grid gap-5 p-4 @[760px]:p-7 @[860px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] @[860px]:gap-7">
          <div className="grid content-center justify-items-start gap-2">
            <div className="flex items-center gap-3"><span className="grid h-[52px] w-[52px] shrink-0 place-items-center rounded-2xl bg-[#fff8f1]"><KindIcon kind={envelope.kind} className="h-[34px] w-[34px]" /></span>
              <div className="min-w-0"><h1 className="text-[22px] font-bold leading-tight tracking-tight [overflow-wrap:anywhere]">{envelope.name}</h1><p className="text-[#dcc9ba]">{due ? t(envelope.repeats ? "card.dueMonthly" : "card.due", { day: by(due) }) : t("card.noDay")}</p></div>
            </div>
            <h2 className="mt-1.5 text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[31px]" data-testid="envelope-outcome">{data.open ? said.title : t("card.closed")}</h2>
            <p className="max-w-[56ch] text-[#dcc9ba]">{data.open ? said.sub : t("card.closedText")}</p>
            {canWrite && !paid && (form
              ? <div className="mt-1 w-full max-w-[460px]"><MoveForm key={form} dark envelope={envelope} direction={form} money={data.money} perDay={pace.perDay} today={today} onDone={onDone} onClose={() => setForm(null)} /></div>
              : <div className="mt-2 flex w-full flex-wrap gap-2.5">
                <button type="button" className={cn(LIGHT, "max-[480px]:w-full")} data-testid="envelope-put" onClick={() => setForm("in")}><ArrowDown aria-hidden />{t("put")}</button>
                {sum > 0 && <button type="button" className={cn(QUIET, "max-[480px]:w-full")} data-testid="envelope-take" onClick={() => setForm("out")}><ArrowUp aria-hidden />{t("take")}</button>}
              </div>)}
          </div>
          <div className="grid content-center gap-2.5 border-t border-white/15 pt-4 @[860px]:border-l @[860px]:border-t-0 @[860px]:pl-7 @[860px]:pt-0">
            <p className="text-[#dcc9ba]">{t("card.inside")}</p>
            <strong className="whitespace-nowrap text-[36px] font-bold leading-none tracking-[-0.03em] tabular-nums @[1010px]:text-[42px]" data-testid="envelope-sum">{exact(sum, currency)}</strong>
            <Fill envelope={envelope} colour={colour} dark />
            {goal && <dl className="grid grid-cols-2 gap-3 pt-1"><div><dt className="text-[14px] text-[#dcc9ba]">{t("card.goal")}</dt><dd className="whitespace-nowrap text-[17px] font-bold tabular-nums">{round(goal, currency)}</dd></div>{envelope.paid > 0 && <div><dt className="text-[14px] text-[#dcc9ba]">{t("card.paid")}</dt><dd className="whitespace-nowrap text-[17px] font-bold tabular-nums" data-testid="envelope-paid">{round(envelope.paid, currency)}</dd></div>}{missing > 0 && <div><dt className="text-[14px] text-[#dcc9ba]">{t("card.missing")}</dt><dd className="whitespace-nowrap text-[17px] font-bold tabular-nums" data-testid="envelope-missing">{round(missing, currency)}</dd></div>}</dl>}
          </div>
        </div>
      </section>
      <EnvelopeAsks asks={data.asks} canWrite={canWrite} onDone={onDone} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @[860px]:grid-cols-[minmax(0,1.62fr)_minmax(0,1fr)]">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {goal && bars.some((bar) => bar.sum > 0) && <section className={cn(PANEL, "grid gap-2 p-4 @[760px]:p-5")} data-testid="envelope-past"><h2 className="text-[18px] font-bold tracking-tight">{t("card.filled")}</h2><Bars bars={bars} goal={goal} goalText={t("fore.need", { sum: round(goal, currency) })} text={(amount) => round(Math.round(amount), currency).replace(/\u00a0[^\u00a0]*$/, "")} /></section>}
          <Moves moves={data.moves} currency={currency} today={today} />
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {canDelete && paid && <CloseCard data={data} />}
          {data.open && <RuleCard data={data} canWrite={canWrite} onDone={onDone} />}
          {data.open && envelope.kind === "tax" && data.hints.tax && currency === "AZN" && (
            <section className={cn(PANEL, "grid gap-2 p-4 @[760px]:p-5")} data-testid="envelope-hint">
              <h2 className="flex items-center gap-3 text-[18px] font-bold tracking-tight"><KindIcon kind="tax" />{t("card.howMuch")}</h2>
              <p className="text-[15px] leading-snug">{t.rich("card.taxText", { month: monthIn(data.hints.tax.month), sum: round(data.hints.tax.sum, currency), day: by(data.hints.tax.due), b: (chunk) => <b className="whitespace-nowrap font-semibold">{chunk}</b> })}</p>
              {canWrite && goal !== data.hints.tax.sum && <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px]"><Link href={`${FUNDS_PATH}/${envelope.id}/edit`}>{t("card.changeGoal")}</Link></Button>}
            </section>
          )}
          {canDelete && !paid && <CloseCard data={data} />}
        </div>
      </div>
    </>
  )
}

function RuleCard({ data, canWrite, onDone }: { data: EnvelopeCard; canWrite: boolean; onDone: () => void }) {
  const words = useEnvelopeWords()
  const { t, round } = words
  const { envelope, thisMonth } = data
  const [busy, setBusy] = useState(false)
  // One is the usual; those turned off beside a working one are history.
  const working = envelope.rules.filter((rule) => rule.active)
  const shown = working.length > 0 ? working : envelope.rules.slice(0, 1)
  const turn = async (ruleId: string, active: boolean) => {
    setBusy(true)
    try { await askFunds(`/${envelope.id}/rule`, "POST", { ruleId, active }); toast.success(t(active ? "card.ruleOn" : "card.ruleOff")) } catch (error) { toast.error(words.refusal(error)) } finally { setBusy(false); onDone() }
  }
  return (
    <section className={cn(PANEL, "grid gap-3 p-4 @[760px]:p-5")} data-testid="envelope-rules">
      <h2 className="flex items-center gap-3 text-[18px] font-bold tracking-tight">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/accounting/swap.svg" alt="" className="h-9 w-9" />{t("card.byItself")}
      </h2>
      {shown.length === 0 && <p className="text-[15px] text-muted-foreground">{t("card.noRule")}</p>}
      {shown.map((rule) => (
        <div key={rule.id} className="flex items-center justify-between gap-3">
          <p className={cn("text-[16px] font-semibold leading-snug", !rule.active && "text-muted-foreground")}>{words.rule(rule, envelope.currency)}</p>
          {canWrite && <Switch checked={rule.active} label={words.rule(rule, envelope.currency)} testId={`rule-${rule.id}`} onChange={() => { if (!busy) void turn(rule.id, !rule.active) }} />}
        </div>
      ))}
      {shown.length > 0 && <p className="text-[14.5px] leading-snug text-muted-foreground" data-testid="rule-month">{working.length === 0 ? t("card.ruleIsOff") : thisMonth.count > 0 ? t("card.thisMonth", { sum: round(thisMonth.sum, envelope.currency), count: thisMonth.count }) : t("card.nothingYet")}</p>}
      {canWrite && <Button asChild variant="outline" className="h-11 !rounded-xl text-[15px]"><Link href={`${FUNDS_PATH}/${envelope.id}/edit`} data-testid="rule-change">{busy && <Loader2 className="animate-spin" aria-hidden />}{t(shown.length > 0 ? "card.changeRule" : "card.addRule")}</Link></Button>}
    </section>
  )
}

/** Closing is asked twice: what was set aside becomes free at once. */
function CloseCard({ data }: { data: EnvelopeCard }) {
  const words = useEnvelopeWords()
  const { t, round } = words
  const router = useRouter()
  const { envelope } = data
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const close = async () => {
    setBusy(true)
    try { await askFunds(`/${envelope.id}`, "DELETE"); toast.success(t("card.closedNow", { name: envelope.name })); router.push(FUNDS_PATH) } catch (error) { toast.error(words.refusal(error)); setBusy(false) }
  }
  return (
    <section className={cn(PANEL, "grid gap-3 p-4 @[760px]:p-5")} data-testid="envelope-close">
      <h2 className="text-[18px] font-bold tracking-tight">{t("card.notNeeded")}</h2>
      <p className="text-[15px] leading-snug text-muted-foreground">{envelope.sum > 0 ? t("card.closeText", { sum: round(envelope.sum, envelope.currency) }) : t("card.closeEmpty")}</p>
      {sure ? <div className="flex flex-wrap gap-2"><Button variant="destructive" className="h-11 flex-auto !rounded-xl text-[15px]" data-testid="close-sure" disabled={busy} onClick={() => void close()}>{busy && <Loader2 className="animate-spin" aria-hidden />}{t("card.closeYes")}</Button><Button variant="outline" className="h-11 flex-auto !rounded-xl text-[15px]" onClick={() => setSure(false)}>{t("card.closeNo")}</Button></div>
        : <Button variant="outline" className="h-11 !rounded-xl text-[15px]" data-testid="close-ask" onClick={() => setSure(true)}>{t("card.close")}</Button>}
    </section>
  )
}
