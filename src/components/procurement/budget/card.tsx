"use client"

/** One budget: what is left of it, the orders that took from it, who changed it and why. */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, ArrowRightLeft, ChevronRight, Loader2, Lock, Pencil, RotateCw, ShieldAlert, Unlock } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { OrderStatusBadge } from "@/components/procurement/status-badge"
import { Pill } from "@/components/erp/work-parts"
import { MoreActions } from "@/components/record-actions/record-actions"
import { Block, HERO, LIGHT, QUIET, sumText, useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { nextPeriod } from "@/lib/procurement/budget/rules"
import type { BudgetCard as Card, BudgetChange } from "@/lib/procurement/budget/store"
import { readSum } from "./new-budget"
import { BUDGETS_ADDRESS, BudgetRefusal, LEGEND, Scale, StateTag, budgetRequest, useBudgetRefusal, usePeriod } from "./parts"

type Ask = "amount" | "carry" | "close" | "rule"
const FIELD = "min-h-[50px] w-full rounded-xl border-0 bg-[#fff8f1] px-3.5 text-base text-[#2a1c12] placeholder:text-[#8a7566] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]"

export function BudgetCardPage({ id }: { id: string }) {
  const t = useTranslations("procurement.budgets"), locale = useLocale(), router = useRouter(), refusal = useBudgetRefusal(), period = usePeriod(), { day, moment } = useCardDays()
  const [card, setCard] = useState<(Card & { mayWrite: boolean }) | null>(null), [problem, setProblem] = useState<"missing" | "failed" | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null), [busy, setBusy] = useState(false), [said, setSaid] = useState("")
  const [amount, setAmount] = useState(""), [reason, setReason] = useState(""), [rule, setRule] = useState<{ warnPct: number; onOver: "ask" | "warn" }>({ warnPct: 80, onOver: "ask" })
  const reads = useRef(0)
  const load = useCallback(() => {
    const read = ++reads.current
    budgetRequest<Card & { mayWrite: boolean }>(`/budgets/${id}`).then((next) => { if (read === reads.current) { setCard(next); setProblem(null) } }, (error) => { if (read === reads.current) setProblem(error instanceof BudgetRefusal && error.code === "NOT_FOUND" ? "missing" : "failed") })
  }, [id])
  useEffect(() => { load() }, [load])
  const open = (what: Ask) => { setAsk(what); setSaid(""); setReason(""); setAmount(card ? String(card.amount) : ""); if (card) setRule({ warnPct: card.warnPct, onOver: card.onOver }) }
  const change = async (body: BudgetChange) => {
    setBusy(true); setSaid("")
    try {
      const next = await budgetRequest<{ id: string }>(`/budgets/${id}`, "PATCH", body)
      toast.success(t(`done.${body.act}`)); setAsk(null)
      if (next.id !== id) router.push(`${BUDGETS_ADDRESS}/${next.id}`)
      else load()
    } catch (error) { setSaid(refusal(error)); if (body.act === "reopen") toast.error(refusal(error)) } finally { setBusy(false) }
  }
  const back = <Link href={BUDGETS_ADDRESS} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden />{t("back")}</Link>
  if (!card) return problem ? <div className="grid justify-items-center gap-3 py-16 text-center text-muted-foreground" data-testid={`budget-${problem}`}><p>{t(problem)}</p>{problem === "failed" && <Button variant="outline" className="h-11 rounded-xl" onClick={load}><RotateCw className="mr-2 size-4" />{t("again")}</Button>}{back}</div> : <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>

  const money = (value: number) => sumText(value, card.currency, locale), standing = card.status === "open", after = nextPeriod(card.start, card.end)
  const yes = () => {
    if (ask === "amount") { const value = readSum(amount); if (value === null) { setSaid(t("form.needSum")); return } if (!reason.trim()) { setSaid(t("refused.REASON_NEEDED")); return } void change({ act: "amount", amount: value, reason: reason.trim() }) }
    else if (ask === "rule") void change({ act: "rule", ...rule })
    else if (ask) void change({ act: ask })
  }
  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="budget-card">
      <div className="flex flex-wrap items-center justify-between gap-2">{back}<div className="flex items-center gap-2"><HelpButton slug="procurement-budgets" variant="label" />{card.mayWrite && standing && <MoreActions className="!flex-none" triggerClassName="min-h-11 whitespace-nowrap" items={[
        { id: "rule", icon: <ShieldAlert />, label: t("act.rule"), sub: t("actSub.rule"), testId: "budget-more-rule", onClick: () => open("rule") },
        { id: "close", icon: <Lock />, label: t("act.close"), sub: t("actSub.close"), testId: "budget-more-close", onClick: () => open("close") },
      ]} />}</div></div>
      <section className={HERO} data-testid="budget-hero" data-state={card.state}>
        <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,320px)] @[760px]:gap-8 @[760px]:p-6">
          <div className="grid content-start gap-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5"><h1 className="text-[21px] font-bold leading-tight [overflow-wrap:anywhere]" data-testid="budget-title">{card.department.name} · {card.category || t("anything")}</h1><span className="rounded-full bg-[#fff8f1]"><StateTag state={card.state} /></span></div>
            <p className="text-[#dcc9ba]">{period(card.start, card.end)}</p>
            {ask ? (
              <form className="mt-1 grid max-w-[560px] gap-3" data-testid="budget-ask" data-ask={ask} onSubmit={(event) => { event.preventDefault(); if (!busy) yes() }} onKeyDown={(event) => { if (event.key === "Escape") setAsk(null) }}>
                <p className="text-[22px] font-bold leading-tight">{t(`ask.${ask}.title`)}</p>
                <p className="text-[#dcc9ba]">{t(`ask.${ask}.text`, { sum: money(card.free), period: period(after.start, after.end) })}</p>
                {ask === "amount" && <><input autoFocus inputMode="decimal" aria-label={t("form.sum")} value={amount} onChange={(event) => setAmount(event.target.value)} className={cn(FIELD, "text-xl font-bold tabular-nums")} data-testid="budget-ask-amount" /><input aria-label={t("reason")} placeholder={t("reason")} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} className={FIELD} data-testid="budget-ask-reason" /></>}
                {ask === "rule" && <div className="grid gap-2 rounded-2xl bg-card p-3 text-foreground"><div className="flex flex-wrap gap-2">{(["ask", "warn"] as const).map((one) => <Pill key={one} on={rule.onOver === one} onPress={() => setRule({ ...rule, onOver: one })}>{t(`rule.${one}.name`)}</Pill>)}</div><p className="text-sm text-muted-foreground">{t("form.warnAt")}</p><div className="flex flex-wrap gap-2">{[70, 80, 90].map((one) => <Pill key={one} on={rule.warnPct === one} onPress={() => setRule({ ...rule, warnPct: one })}>{one}%</Pill>)}</div></div>}
                {said && <p className="font-semibold text-[#ffb3a8]" role="alert" data-testid="budget-ask-problem">{said}</p>}
                <div className="flex flex-wrap gap-2.5"><button type="submit" disabled={busy} className={LIGHT} data-testid="budget-ask-yes">{busy && <Loader2 className="animate-spin" aria-hidden />}{t(`ask.${ask}.yes`)}</button><button type="button" disabled={busy} className={QUIET} onClick={() => setAsk(null)}>{t("no")}</button></div>
              </form>
            ) : <>
              <p className="text-[#dcc9ba]">{t(card.free < 0 ? "overLabel" : "left")}</p>
              <p className={cn("text-[34px] font-bold leading-none tracking-tight tabular-nums @[760px]:text-[42px]", card.free < 0 && "text-[#ffb3a8]")} data-testid="budget-free">{money(Math.abs(card.free))}</p>
              <Scale of={card} thick />
              <p className="text-[#dcc9ba]" data-testid="budget-says">{card.unknown ? t("unknown", { count: card.unknown }) : card.endsOn ? t("pace", { day: day(card.endsOn) }) : t(`says.${card.state}`)}</p>
              {card.mayWrite && <div className="mt-1 flex flex-wrap gap-2.5">{standing ? <><button type="button" className={cn(LIGHT, "max-[480px]:w-full")} onClick={() => open("amount")} data-testid="budget-act-amount"><Pencil aria-hidden />{t("act.amount")}</button>{card.free > 0 && <button type="button" className={QUIET} onClick={() => open("carry")} data-testid="budget-act-carry"><ArrowRightLeft aria-hidden />{t("act.carry")}</button>}</> : <button type="button" disabled={busy} className={LIGHT} onClick={() => void change({ act: "reopen" })} data-testid="budget-act-reopen"><Unlock aria-hidden />{t("act.reopen")}</button>}</div>}
            </>}
          </div>
          <dl className="grid content-center gap-2.5 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0">
            <div className="flex justify-between gap-3"><dt className="text-[#dcc9ba]">{t("given")}</dt><dd className="font-semibold tabular-nums" data-testid="budget-amount">{money(card.amount)}</dd></div>
            {LEGEND.map(([key, colour]) => <div key={key} className="flex justify-between gap-3"><dt className="flex items-center gap-2 text-[#dcc9ba]"><span className={cn("size-3 rounded-full", colour)} aria-hidden />{t(key)}</dt><dd className="font-semibold tabular-nums" data-testid={`budget-${key}`}>{money(card[key])}</dd></div>)}
          </dl>
        </div>
      </section>
      <div className="grid items-start gap-4 @[860px]:grid-cols-[minmax(0,1fr)_minmax(0,400px)]">
        <Block title={t("orders")} testId="budget-orders">
          {!card.orders.length ? <p className="text-muted-foreground">{t("noOrders")}</p> : <ul className="divide-y">{card.orders.map((one) => (
            <li key={one.id}><Link href={`/procurement/orders/${one.id}`} className="-mx-2 flex min-h-14 items-center gap-3 rounded-xl px-2 py-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="grid min-w-0 flex-1 gap-1"><span className="flex flex-wrap items-center gap-2 font-semibold">{one.number}<OrderStatusBadge status={one.status} /></span><span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{one.supplier} · {day(one.at)}</span></span><span className="shrink-0 font-semibold tabular-nums">{one.sum === null ? t("noRate") : money(one.sum)}</span><ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden /></Link></li>
          ))}</ul>}
        </Block>
        <Block title={t("history")} testId="budget-history">
          <ul className="grid gap-3.5">{card.events.map((one) => (
            <li key={one.id} className="border-l-2 pl-3" data-testid={`budget-event-${one.kind}`}>
              <p className="font-semibold leading-snug [overflow-wrap:anywhere]">{t(`event.${one.kind}` as never, { was: money(one.was ?? 0), sum: money(one.amount ?? 0), order: one.order?.number ?? "" } as never)}</p>
              {one.reason && <p className="text-sm [overflow-wrap:anywhere]">«{one.reason}»</p>}
              <p className="text-sm text-muted-foreground">{[one.by, moment(one.at)].filter(Boolean).join(" · ")}</p>
            </li>
          ))}</ul>
        </Block>
      </div>
    </div>
  )
}
