"use client"

/**
 * A new envelope, or an old one changed: what for, how much and by which day, how it fills — and beside it, live, when it
 * will be full at that pace. The forecast is counted with the functions the server counts with.
 */
import { useEffect, useId, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, Info, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Choice, fieldClass, HERO, Labelled, PANEL, QUIET } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { typedNumber } from "@/lib/clm/contract-documents"
import { ENVELOPE_KINDS, forecastPoints, isEnvelopeKind, monthlyToReach, isPaid, nextDue, shareToReach, stateOf, type EnvelopeKind } from "@/lib/finance/envelopes/plan"
import type { EnvelopeBoard, EnvelopeCard, EnvelopeHints, EnvelopeView, Pace } from "@/lib/finance/envelopes/types"
import { cents } from "@/lib/finance/open-items"
import { cn } from "@/lib/utils"
import { askFunds, Bars, EnvelopeRefused, FUNDS_PATH, KindIcon, useEnvelopeWords, useFunds } from "./kit"

type How = "share" | "monthly" | "hand"
interface Form { kind: EnvelopeKind; name: string; goal: string; dueOn: string; repeats: boolean; currency: string; how: How; percent: number; monthly: string }

/** Needed again every month: the tax, the salaries, the instalment. */
const MONTHLY: readonly EnvelopeKind[] = ["tax", "salary", "loan"]
/** The slider goes so far; a rule written before may take more. */
const SLIDER = 40
const plain = (amount: number) => String(cents(amount)).replace(".", ",")

function preset(kind: EnvelopeKind, own: string, hints: EnvelopeHints, perDay: number, today: string): Omit<Form, "name"> {
  const known = kind === "tax" ? hints.tax : kind === "salary" ? hints.salary : null
  const percent = known ? shareToReach(known.sum, perDay, today, known.due, SLIDER) : null
  return { kind, goal: known ? plain(known.sum) : "", dueOn: known?.due ?? "", repeats: MONTHLY.includes(kind), currency: own, how: perDay > 0 ? "share" : "hand", percent: percent ?? 10, monthly: "" }
}

export function EnvelopeFormPage({ id }: { id?: string }) {
  const { t } = useEnvelopeWords()
  const params = useSearchParams()
  const asked = params?.get("kind")
  const board = useFunds<EnvelopeBoard | EnvelopeCard>(id ? `/${encodeURIComponent(id)}` : "")
  const back = id ? `${FUNDS_PATH}/${id}` : FUNDS_PATH
  const { data, failed } = board
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @container" data-testid="envelope-form-page">
      <header className="flex items-center gap-1.5">
        <Button asChild variant="ghost" size="icon" className="h-11 w-11 !rounded-xl"><Link href={back} aria-label={t("back")} data-testid="envelope-back"><ArrowLeft aria-hidden /></Link></Button>
        <h1 className="text-2xl font-bold tracking-tight">{t(id ? "form.edit" : "new")}</h1>
      </header>
      {failed && !data && <p role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{t(failed === "missing" ? "refused.NOT_FOUND" : "failed")}<Button variant="outline" size="sm" onClick={() => void board.read()}>{t("again")}</Button></p>}
      {!data && !failed && <div role="status" aria-label={t("loading")} className="h-[480px] animate-pulse rounded-[22px] bg-muted" />}
      {data && ("envelope" in data
        ? <EnvelopeForm today={data.today} hints={data.hints} pace={{ [data.envelope.currency]: data.pace }} currencies={[data.envelope.currency]} before={data.envelope} back={back} />
        : <EnvelopeForm today={data.today} hints={data.hints} pace={data.pace} currencies={data.money.map((one) => one.currency)} asked={isEnvelopeKind(asked) ? asked : null} back={back} />)}
    </div>
  )
}

function EnvelopeForm({ today, hints, pace, currencies, before, asked, back }: {
  today: string; hints: EnvelopeHints; pace: Record<string, Pace>; currencies: readonly string[]; before?: EnvelopeView; asked?: EnvelopeKind | null; back: string
}) {
  const words = useEnvelopeWords()
  const { t, round, by, monthIn } = words
  const router = useRouter()
  const ids = useId()
  const perDayOf = (currency: string) => pace[currency]?.perDay ?? 0
  const working = before?.rules.filter((rule) => rule.active) ?? []
  const [form, setForm] = useState<Form>(() => {
    if (!before) { const kind = asked ?? "tax"; return { ...preset(kind, currencies[0], hints, perDayOf(currencies[0]), today), name: t(`kind.${kind}`) } }
    const rule = working[0] ?? before.rules[0]
    return {
      kind: before.kind, name: before.name, goal: before.goal ? plain(before.goal) : "", dueOn: before.due ?? before.dueOn ?? "", repeats: before.repeats, currency: before.currency,
      how: working.length === 0 ? "hand" : working[0].share ? "share" : "monthly", percent: rule?.share ? Math.round(rule.share * 1000) / 10 : 10, monthly: rule?.monthly ? plain(rule.monthly) : "",
    }
  })
  const [requestKey] = useState(() => crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [problems, setProblems] = useState<{ name?: string; goal?: string; due?: string; how?: string }>({})
  const set = (next: Partial<Form>) => { setForm((now) => ({ ...now, ...next })); setProblems({}) }
  const { currency } = form
  const perDay = perDayOf(currency)
  const goal = cents(typedNumber(form.goal) ?? Number.NaN)
  const monthly = cents(typedNumber(form.monthly) ?? Number.NaN)
  const due = nextDue(form.dueOn || null, form.repeats, today)
  // Paid for the aim it had: a new sum or a new day begins from nothing, as the server counts it.
  const paid = before && (!isPaid(before) || (goal === before.goal && form.dueOn === (before.due ?? before.dueOn ?? ""))) ? before.paid : 0
  const named = !!before || form.kind === "purchase" || form.kind === "other" || form.kind === "loan"
  const slider = Math.max(SLIDER, Math.ceil(form.percent))

  const pick = (kind: EnvelopeKind) => {
    if (before) return set({ kind })
    // What the person wrote themselves stays; what the CRM offered goes with the kind.
    const offered = preset(form.kind, currency, hints, perDay, today)
    const next = preset(kind, currency, hints, perDay, today)
    set({
      kind, name: form.name === t(`kind.${form.kind}`) || !form.name ? t(`kind.${kind}`) : form.name, repeats: next.repeats && (form.dueOn === offered.dueOn ? !!next.dueOn || next.repeats : form.repeats),
      ...(form.goal === offered.goal ? { goal: next.goal } : {}), ...(form.dueOn === offered.dueOn ? { dueOn: next.dueOn } : {}), ...(form.percent === offered.percent ? { percent: next.percent } : {}),
    })
  }

  const save = async () => {
    const wrong = {
      ...(!form.name.trim() ? { name: t("refused.NAME_REQUIRED") } : {}), ...(!(goal > 0) ? { goal: t("refused.GOAL_INVALID") } : {}),
      ...(form.how === "monthly" && !(monthly > 0) ? { how: t("refused.MONTHLY_INVALID") } : {}),
    }
    if (Object.keys(wrong).length > 0) {
      setProblems(wrong)
      document.getElementById(`${ids}-${wrong.name ? "name" : wrong.goal ? "goal" : "monthly"}`)?.focus()
      return
    }
    setBusy(true)
    try {
      const body = { name: form.name.trim(), kind: form.kind, goal, dueOn: form.dueOn || null, repeats: form.repeats && !!form.dueOn, how: form.how, percent: form.how === "share" ? form.percent : null, monthly: form.how === "monthly" ? monthly : null }
      if (before) await askFunds(`/${before.id}`, "PUT", body)
      else await askFunds("", "POST", { ...body, currency, requestKey })
      toast.success(t(before ? "form.saved" : "form.made", { name: body.name }))
      router.push(back)
    } catch (error) {
      const said = words.refusal(error)
      const code = error instanceof EnvelopeRefused ? error.code : null
      if (code === "NAME_REQUIRED") setProblems({ name: said }); else if (code === "GOAL_INVALID") setProblems({ goal: said }); else if (code === "DAY_INVALID") setProblems({ due: said }); else if (code === "SHARE_INVALID" || code === "MONTHLY_INVALID") setProblems({ how: said }); else toast.error(said)
      setBusy(false)
    }
  }

  const known = form.kind === "tax" ? hints.tax : form.kind === "salary" ? hints.salary : null
  const card = cn(PANEL, "grid grid-cols-[minmax(0,1fr)] gap-3.5 p-4 @[760px]:p-5")
  return (
    <form className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @[900px]:grid-cols-[minmax(0,1.28fr)_minmax(0,1fr)]" noValidate onSubmit={(event) => { event.preventDefault(); void save() }} data-testid="envelope-form">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <section className={card}>
          <h2 className="text-[18px] font-bold tracking-tight">{t("form.what")}</h2>
          <div className="@container"><div role="group" aria-label={t("form.what")} className="grid grid-cols-2 gap-2 @[560px]:grid-cols-4">
            {ENVELOPE_KINDS.map((kind) => (
              <button key={kind} type="button" data-crm-color-role="toggle" data-testid={`form-kind-${kind}`} aria-pressed={form.kind === kind} onClick={() => pick(kind)} className={cn("flex min-h-[60px] items-center gap-1.5 rounded-xl border px-2.5 py-2 text-left text-[14px] font-semibold leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", form.kind === kind ? "border-orange-700 bg-orange-50 text-orange-800 dark:border-orange-400 dark:bg-orange-500/15 dark:text-orange-300" : "bg-card hover:border-foreground/40")}>
                <KindIcon kind={kind} className="h-7 w-7" /><span className="min-w-0 break-words">{t(`kind.${kind}`)}</span>
              </button>
            ))}
          </div></div>
          {named && <Labelled label={t("form.name")} htmlFor={`${ids}-name`} problem={problems.name}><input id={`${ids}-name`} data-testid="form-name" value={form.name} maxLength={200} placeholder={t("form.nameHint")} aria-invalid={!!problems.name} onChange={(event) => set({ name: event.target.value })} className={fieldClass(false, !!problems.name)} /></Labelled>}
        </section>

        <section className={card}>
          <h2 className="text-[18px] font-bold tracking-tight">{t("form.howMuch")}</h2>
          {!before && currencies.length > 1 && <Choice label={t("form.currency")} options={currencies.map((code) => ({ id: code, label: code }))} value={currency} onChange={(code) => set({ currency: code })} />}
          <div className="grid gap-3.5 @[480px]:grid-cols-2">
            <Labelled label={t("form.goal", { currency })} htmlFor={`${ids}-goal`} problem={problems.goal}><input id={`${ids}-goal`} data-testid="form-goal" inputMode="decimal" autoComplete="off" value={form.goal} aria-invalid={!!problems.goal} onChange={(event) => set({ goal: event.target.value })} className={cn(fieldClass(false, !!problems.goal), "text-lg font-semibold tabular-nums")} /></Labelled>
            <Labelled label={t("form.due")} htmlFor={`${ids}-due`} problem={problems.due}><input id={`${ids}-due`} data-testid="form-due" type="date" min={today} value={form.dueOn} aria-invalid={!!problems.due} onChange={(event) => set({ dueOn: event.target.value })} className={fieldClass(false, !!problems.due)} /></Labelled>
          </div>
          {form.dueOn && (
            <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-[15px]"><input type="checkbox" className="h-5 w-5 accent-[#c8460b]" data-testid="form-repeats" checked={form.repeats} onChange={(event) => set({ repeats: event.target.checked })} />{t("form.repeats", { day: Number(form.dueOn.slice(8, 10)) })}</label>
          )}
          {known && currency === currencies[0] && (
            <p className="flex items-start gap-2.5 rounded-xl bg-muted/70 px-3.5 py-2.5 text-[14.5px] leading-snug" data-testid="form-hint"><Info className="mt-0.5 h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden />
              <span>{form.kind === "tax" ? t("form.taxHint", { month: monthIn(hints.tax!.month), sum: round(known.sum, currency), day: by(known.due) }) : t("form.salaryHint", { sum: round(known.sum, currency), day: hints.salary!.day })}
                {(goal !== known.sum || form.dueOn !== known.due) && <> <button type="button" data-testid="form-take-hint" className="rounded font-semibold text-orange-800 underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300" onClick={() => set({ goal: plain(known.sum), dueOn: known.due })}>{t("form.takeHint")}</button></>}</span>
            </p>
          )}
          {!form.dueOn && !known && <p className="text-[14.5px] text-muted-foreground">{t("form.noDay")}</p>}
        </section>

        <section className={card}>
          <h2 className="text-[18px] font-bold tracking-tight">{t("form.how")}</h2>
          <Choice label={t("form.how")} options={(["share", "monthly", "hand"] as const).map((one) => ({ id: one, label: t(`how.${one}Way`) }))} value={form.how} onChange={(how) => set({ how })} />
          {form.how === "share" && (
            <div className="grid gap-1.5">
              <p className="flex items-baseline justify-between gap-3"><span className="text-[15px] text-muted-foreground">{t("form.whenPays", { sum: round(1000, currency) })}</span><b className="whitespace-nowrap text-[26px] font-bold tracking-tight tabular-nums" data-testid="form-share-sum">{round(form.percent * 10, currency)}</b></p>
              <input type="range" min={1} max={slider} step={1} value={form.percent} aria-label={t("form.percent")} aria-valuetext={`${form.percent}%`} data-testid="form-percent" onChange={(event) => set({ percent: Number(event.target.value) })} className="h-9 w-full cursor-pointer accent-[#c8460b]" />
              <p className="text-[14.5px] text-muted-foreground">{t("rule.share", { percent: words.percent(form.percent / 100) })}</p>
              {problems.how && <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">{problems.how}</p>}
            </div>
          )}
          {form.how === "monthly" && <div className="max-w-[300px]"><Labelled label={t("form.monthly", { currency })} htmlFor={`${ids}-monthly`} problem={problems.how}><input id={`${ids}-monthly`} data-testid="form-monthly" inputMode="decimal" autoComplete="off" value={form.monthly} aria-invalid={!!problems.how} onChange={(event) => set({ monthly: event.target.value })} className={cn(fieldClass(false, !!problems.how), "text-lg font-semibold tabular-nums")} /></Labelled></div>}
          {form.how === "hand" && <p className="text-[14.5px] text-muted-foreground">{t("form.handText")}</p>}
          {working.length > 1 && <p className="text-[14.5px] text-muted-foreground" data-testid="form-many-rules">{t("form.manyRules", { count: working.length })}</p>}
        </section>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @[900px]:sticky @[900px]:top-20">
        <Forecast form={form} goal={goal} monthly={monthly} due={due} sum={before?.sum ?? 0} paid={paid} pace={pace[currency] ?? null} today={today} slider={slider} onPercent={(percent) => set({ percent })} onMonthly={(sum) => set({ monthly: plain(sum) })} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" data-crm-accent="" className="h-[50px] flex-auto !rounded-2xl px-6 text-base" data-testid="form-save" disabled={busy}>{busy && <Loader2 className="animate-spin" aria-hidden />}{t(before ? "form.save" : "form.make")}</Button>
          <Button asChild variant="ghost" className="h-[50px] !rounded-2xl text-[15px]"><Link href={back}>{t("close")}</Link></Button>
        </div>
        <p className="px-1 text-[14px] text-muted-foreground">{t("stays")}</p>
      </div>
    </form>
  )
}

function Forecast({ form, goal: whole, monthly, due, sum, paid, pace, today, slider, onPercent, onMonthly }: {
  form: Form; goal: number; monthly: number; due: string | null; sum: number; paid: number; pace: Pace | null; today: string; slider: number; onPercent: (percent: number) => void; onMonthly: (sum: number) => void
}) {
  const words = useEnvelopeWords()
  const { t, round, day, by, monthIn } = words
  const { currency, how, percent } = form
  const perDay = pace?.perDay ?? 0
  const rules = useMemo(() => (how === "share" ? [{ share: percent / 100, monthly: null, active: true }] : how === "monthly" && monthly > 0 ? [{ share: null, monthly, active: true }] : []), [how, percent, monthly])
  // What is still to be saved: a part of the purchase may be paid.
  const goal = whole > 0 ? Math.max(0, whole - paid) : whole
  const ready = whole > 0
  const aim = { sum, goal: ready ? whole : null, due, rules, paid }
  const state = stateOf(aim, perDay, today)
  // A screen reader hears the outcome once the hand is off the slider, not every step of it.
  const [said, setSaid] = useState("")
  const title = !ready ? t("fore.start")
    : how === "hand" && state.id !== "paid" ? t("fore.hand", { sum: round(state.missing, currency) })
    : how === "share" && perDay <= 0 ? t("fore.noPace")
    : state.id === "paid" || state.id === "full" ? t(`state.${state.id}`)
    : state.id === "intime" ? t("fore.intime", { day: day(state.on) })
    : state.id === "short" ? t("state.short", { day: by(due!), sum: round(state.lack, currency) })
    : state.id === "someday" ? t("fore.someday", { month: monthIn(state.on!, true), sum: round(goal, currency) })
    : state.id === "past" ? t("fore.past") : t("state.never", { sum: round(state.missing, currency) })
  useEffect(() => { const timer = setTimeout(() => setSaid(title), 500); return () => clearTimeout(timer) }, [title])
  const points = ready && how !== "hand" && !(how === "share" && perDay <= 0) && state.id !== "past" && state.id !== "paid" ? forecastPoints(aim, perDay, today) : []
  const enough = due && state.id === "short" ? (how === "share" ? shareToReach(goal - sum, perDay, today, due, 100) : monthlyToReach(goal - sum, today, due)) : null
  return (
    <section className={cn(HERO, "grid gap-3 p-4 @[760px]:p-6")} data-testid="form-forecast" data-state={ready ? state.id : "start"}>
      <p className="text-[#dcc9ba]">{state.id === "paid" ? form.name : t(how === "hand" ? "fore.byHand" : "fore.title")}</p>
      <h2 className="text-balance text-[23px] font-bold leading-tight tracking-tight @[1010px]:text-[26px]" data-testid="form-outcome">{title}</h2>
      <p className="sr-only" aria-live="polite">{said}</p>
      {points.length > 0 && <Bars dark goal={goal} goalText={t("fore.need", { sum: round(goal, currency) })} text={(amount) => round(Math.round(amount), currency).replace(/\u00a0[^\u00a0]*$/, "")} bars={points.map((point) => ({ key: point.on, label: day(point.on), short: `${Number(point.on.slice(8, 10))} ${words.monthShort(point.on)}`, sum: point.sum, colour: point.sum >= goal - 0.5 ? "#6fd39d" : "#ff9b4a" }))} />}
      <p className="text-[14.5px] leading-snug text-[#dcc9ba]">{state.id === "paid" ? t("state.paidText") : how === "hand" ? t("fore.handText") : how === "share" ? (perDay > 0 ? t("fore.pace", { sum: round(Math.round(pace!.monthly), currency), share: round(Math.round(pace!.monthly * percent / 100), currency) }) : t("fore.noPaceText")) : monthly > 0 ? t("rule.monthly", { sum: round(monthly, currency) }) : t("fore.monthlyEmpty")}</p>
      {enough !== null && (how === "monthly" || enough <= Math.max(slider, 60)) && <button type="button" className={cn(QUIET, "justify-self-start max-[480px]:w-full")} data-testid="form-enough" onClick={() => (how === "share" ? onPercent(enough) : onMonthly(enough))}>{how === "share" ? t("fore.makePercent", { percent: enough }) : t("fore.makeMonthly", { sum: round(enough, currency) })}</button>}
    </section>
  )
}
