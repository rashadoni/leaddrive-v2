"use client"

/**
 * «Сценарий продаж» on a person's card and on a deal (owner 2026-12-08, mockup «Ssenari kartda,
 * sövdələşmədə və menyuda»; redrawn 2026-12-13 by the mockup «План касаний в сделке» — «Давай»).
 *
 * One thing at a time. While a plan runs: its steps on a line, and the one to do now with everything it
 * needs — the number and what to talk about, the letter ready to send, the WhatsApp text — and the answers
 * in plain words. The touch is closed right here with the queue's own routes; a mistaken press is taken
 * back («Geri qaytar»), a sent letter is not. When nothing is due it says so and names the next day.
 * A deal without a plan asks «what is with the client now?» (deal-plan-picker.tsx); a finished one says
 * how it ended and what each step brought.
 */
import { useCallback, useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/hint"
import { cn } from "@/lib/utils"
import { useStageLabel } from "@/lib/status-labels"
import { fillVars, useTouchLetter, type ComposerTouch } from "@/components/sequences/email-composer"
import { DealPlanPicker } from "@/components/sequences/deal-plan-picker"
import { KIND_ICON, capital, daysFromToday, kindOf, useDayWords } from "@/components/sequences/plan-look"
import { announceSequenceTouchesChanged } from "@/lib/client/sequence-touch-events"
import type { EntitySequence, EntitySequenceStep } from "@/lib/sequence-entity-view"
import type { DealPlan } from "@/lib/sequence-deal-plans"
import { Check, Phone, Zap } from "lucide-react"

type Person = { name: string; company: string | null; email: string | null; phone: string | null }
type Loaded = {
  person: Person | null
  sequences: EntitySequence[]
  owner: { id: string; name: string | null } | null
  autoStarts: { name: string; stage: string | null; stageName?: string | null; quote: boolean }[]
  plans: DealPlan[]
  timeZone: string
}

type Props =
  | { mode: "entity"; entityType: "lead" | "contact"; entityId: string; reloadToken?: number | string }
  | {
      mode: "deal"; dealId: string; reloadToken?: number | string; canStart: boolean
      /** The deal is won or lost: no plan is offered, a finished one still says how it went. */
      closed?: boolean
      /** «Закрываем сделку» on the last step: the page asks why it was lost. */
      onCloseDeal?: () => void
    }

type Outcome = "done" | "no_answer" | "skipped" | "agreed"
const ENDINGS = ["agreed", "replied", "meeting_booked", "deal_closed", "manual", "opted_out"] as const
const FOLDED_KEY = "leaddrive:deal-plan-folded"
/** A line of circles while they fit; a longer plan stands as a list. */
const STEPS_IN_LINE = 7

/** One message at a time. A toast with the same id keeps the fields it is not given, so «Geri qaytar» of the press
 *  before would stand under «Məktub göndərildi»: it is taken away by name. */
const PLAIN = { id: "sequence-touch", action: undefined }

const readFolded = () => { try { return window.localStorage.getItem(FOLDED_KEY) === "1" } catch { return false } }

/** The letter of the step, written and sent in place. */
function LetterTouch({ touch, disabled, onSent, onMarkSent }: { touch: ComposerTouch; disabled: boolean; onSent: () => void; onMarkSent: () => void }) {
  const t = useTranslations("sequencesPage")
  const letter = useTouchLetter({ touch, onSent, onMarkSent })
  return (
    <div className="space-y-3">
      {letter.fields(6)}
      <Button className="h-11 max-sm:w-full" disabled={disabled || letter.sending || !touch.entityEmail} onClick={letter.send}>
        {letter.sending ? t("composer.sending") : t("personCard.sendLetter")}
      </Button>
    </div>
  )
}

/** A message opens in the manager's own app with the text as it stands here; then the step is marked. */
function MessageTouch({ kind, phone, text, disabled, onDone }: { kind: "whatsapp" | "sms"; phone: string | null; text: string; disabled: boolean; onDone: () => void }) {
  const t = useTranslations("sequencesPage.personCard")
  const [value, setValue] = useState(text)
  const [opened, setOpened] = useState(false)
  const digits = phone ? phone.replace(/[^\d]/g, "") : ""
  const href = kind === "whatsapp"
    ? `https://wa.me/${digits}${value ? `?text=${encodeURIComponent(value)}` : ""}`
    : `sms:${phone ?? ""}${value ? `?body=${encodeURIComponent(value)}` : ""}`
  return (
    <div className="space-y-3">
      <label className="grid gap-1.5 text-[13px] text-muted-foreground">
        {t("textOf.whatsapp")}
        <textarea
          rows={3}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className={cn("w-full resize-y rounded-xl border px-3 py-2.5 text-base text-foreground sm:text-sm", kind === "whatsapp" ? "rounded-br-sm border-transparent bg-emerald-100 dark:bg-emerald-950/60" : "border-input bg-background")}
        />
      </label>
      {!digits && <p className="text-sm text-destructive">{t("noPhone")}</p>}
      {opened && <p className="text-sm">{t("openedHint")}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {digits && (
          <a
            href={href}
            target={kind === "whatsapp" ? "_blank" : undefined}
            rel="noopener noreferrer"
            onClick={() => setOpened(true)}
            className={cn(
              "inline-flex h-11 items-center justify-center rounded-md px-4 text-sm font-medium max-sm:w-full",
              opened ? "border border-border bg-card hover:bg-muted" : "bg-primary text-primary-foreground hover:bg-primary/90",
            )}
            data-crm-button={opened ? "outline" : "default"}
          >
            {kind === "whatsapp" ? t("openWhatsApp") : t("openSms")}
          </a>
        )}
        {(opened || !digits) && <Button className="h-11 max-sm:w-full" disabled={disabled} onClick={onDone}><Check className="h-4 w-4" aria-hidden="true" />{t("sent")}</Button>}
      </div>
    </div>
  )
}

export function PersonSequenceCard(props: Props) {
  const t = useTranslations("sequencesPage.personCard")
  const stageLabel = useStageLabel()
  const locale = useLocale()
  const { day, shortDay, date } = useDayWords()
  const [data, setData] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [early, setEarly] = useState<string | null>(null)
  const [askStop, setAskStop] = useState<string | null>(null)
  const [startNote, setStartNote] = useState("")
  const [picking, setPicking] = useState(false)
  const [folded, setFolded] = useState(false)
  useEffect(() => { setFolded(readFolded()) }, [])

  const key = props.mode === "entity" ? `${props.entityType}:${props.entityId}` : `deal:${props.dealId}`
  const load = useCallback(async () => {
    const tz = new Date().getTimezoneOffset()
    const url = props.mode === "entity"
      ? `/api/v1/sequences/for-entity?entityType=${props.entityType}&entityId=${encodeURIComponent(props.entityId)}&tzOffset=${tz}`
      : `/api/v1/sequences/for-deal?dealId=${encodeURIComponent(props.dealId)}&tzOffset=${tz}&locale=${locale}`
    try {
      const res = await fetch(url)
      const body = await res.json().catch(() => null)
      if (!res.ok || !body?.success) { setFailed(true); return }
      setFailed(false)
      const list = <T,>(value: unknown) => (Array.isArray(value) ? (value as T[]) : [])
      setData({
        person: (props.mode === "entity" ? body.data?.entity : body.data?.contact) ?? null,
        sequences: list<EntitySequence>(body.data?.sequences),
        owner: body.data?.owner ?? null,
        autoStarts: list<Loaded["autoStarts"][number]>(body.data?.autoStarts),
        plans: list<DealPlan>(body.data?.plans),
        timeZone: body.data?.timeZone ?? "Asia/Baku",
      })
    } catch {
      setFailed(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, locale])
  // Read again when the page says the person or the deal changed (the deal moved to a stage that starts a
  // sequence, a sequence was added from the header): the menu's number is told, as after a touch closed here.
  const [firstToken] = useState(props.reloadToken)
  useEffect(() => {
    void load().then(() => { if (props.reloadToken !== firstToken) announceSequenceTouchesChanged() })
  }, [load, props.reloadToken, firstToken])

  const changed = async () => {
    setEarly(null)
    setAskStop(null)
    await load()
    announceSequenceTouchesChanged()
  }

  const send = async (id: string, run: () => Promise<Response>): Promise<boolean> => {
    setBusy(id)
    setError("")
    try {
      const res = await run()
      if (!res.ok) setError(t("actionFailed"))
      await changed()
      return res.ok
    } catch {
      setError(t("actionFailed"))
      return false
    } finally {
      setBusy(null)
    }
  }
  const json = (method: string, body: Record<string, unknown>): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const undo = (seq: EntitySequence) => send(seq.enrollmentId, () => fetch(`/api/v1/sequences/enrollments/${seq.enrollmentId}/undo`, json("POST", {})))
  const say = (seq: EntitySequence, text: string) => toast(text, { id: "sequence-touch", duration: 8_000, action: { label: t("undo"), onClick: () => void undo(seq) } })
  const complete = async (seq: EntitySequence, outcome: Outcome) => {
    const kind = kindOf(seq.steps[seq.currentStep]?.type ?? "task")
    if (await send(seq.enrollmentId, () => fetch(`/api/v1/sequences/enrollments/${seq.enrollmentId}/complete-step`, json("POST", { outcome })))) {
      say(seq, outcome === "done" && kind === "call" ? t("result.talked") : outcome === "done" && (kind === "whatsapp" || kind === "sms") ? t("result.sent") : t(`result.${outcome}` as never))
    }
  }
  const patch = async (seq: EntitySequence, body: Record<string, unknown>, said?: string) => {
    if (await send(seq.enrollmentId, () => fetch(`/api/v1/sequences/${seq.sequenceId}/enrollments/${seq.enrollmentId}`, json("PATCH", body))) && said) say(seq, said)
  }

  const start = async (plan: DealPlan, autoStartOnQuote: boolean | undefined) => {
    if (props.mode !== "deal") return
    setBusy("start")
    setStartNote("")
    try {
      const res = await fetch("/api/v1/sequences/for-deal", json("POST", {
        dealId: props.dealId,
        locale,
        ...(plan.sequenceId ? { sequenceId: plan.sequenceId } : { planKey: plan.key }),
        ...(autoStartOnQuote === undefined ? {} : { autoStartOnQuote }),
      }))
      if (res.ok) {
        setPicking(false)
        await changed()
        toast(t("started"), PLAIN)
        return
      }
      const body = await res.json().catch(() => ({}))
      setStartNote(body.code === "IN_ANOTHER_SEQUENCE" ? t("blocked", { name: body.name ?? "—" })
        : body.code === "ALREADY_IN_PLAN" ? t("already")
          : res.status === 403 ? t("noRight") : t("actionFailed"))
    } catch {
      setStartNote(t("actionFailed"))
    } finally {
      setBusy(null)
    }
  }
  const fold = (value: boolean) => {
    setFolded(value)
    try { window.localStorage.setItem(FOLDED_KEY, value ? "1" : "0") } catch { /* a convenience only */ }
  }

  if (!data) return null
  const isDeal = props.mode === "deal"
  const live = data.sequences.filter((s) => s.status === "active" || s.status === "paused")
  const last = live.length === 0 ? data.sequences[0] ?? null : null
  // On a deal only the plan started from this very deal is «how it went here».
  const finished = last && (!isDeal || last.dealId === props.dealId) ? last : null
  const person = data.person
  if (!isDeal && data.sequences.length === 0) return null
  if (isDeal && live.length === 0) {
    if (props.closed && !finished) return null
    if (person && !finished && (!props.canStart || data.plans.length === 0)) return null
  }

  const label = (
    <p className="flex items-center gap-1.5 text-[13px] font-bold text-primary">
      <Zap className="h-3.5 w-3.5" aria-hidden="true" /> {t("label")}
    </p>
  )
  const kindWord = (step: EntitySequenceStep) => t(`kind.${kindOf(step.type)}` as never)
  const resultWord = (step: EntitySequenceStep) => {
    const kind = kindOf(step.type)
    if (!step.result) return t("doneStep")
    if (step.result === "done") return kind === "call" ? t("result.talked") : kind === "whatsapp" || kind === "sms" ? t("result.sent") : t("result.done")
    return t(`result.${step.result}` as never)
  }

  const renderLive = (seq: EntitySequence) => {
    const current = seq.steps[seq.currentStep]
    const active = seq.status === "active" && !!current
    const now = active && (seq.dueNow || early === seq.enrollmentId)
    const kind = current ? kindOf(current.type) : "task"
    const late = seq.overdue && current?.plannedAt ? Math.max(1, -daysFromToday(current.plannedAt)) : 0
    const off = busy === seq.enrollmentId
    const touch: ComposerTouch = {
      enrollmentId: seq.enrollmentId,
      entityName: person?.name ?? "",
      entityCompany: person?.company ?? null,
      entityEmail: person?.email ?? null,
      stepSubject: current?.subject ?? null,
      stepBody: current?.body ?? null,
    }
    const text = current?.body ? fillVars(current.body, touch) : ""
    const line = seq.steps.length <= STEPS_IN_LINE
    const lastStep = seq.currentStep >= seq.steps.length - 1

    return (
      <div key={seq.enrollmentId} data-person-sequence={seq.enrollmentId} className="space-y-[18px]">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">{label}<h3 className="mt-0.5 text-xl font-semibold leading-tight tracking-tight">{seq.sequenceName}</h3></div>
          {seq.status === "paused" && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">{t("paused")}</span>}
        </div>

        <ol
          aria-label={t("stepsLabel")}
          className={cn("grid gap-2.5", line && "@[560px]:grid-cols-[repeat(var(--steps),minmax(0,1fr))] @[560px]:gap-0")}
          style={{ "--steps": seq.steps.length } as React.CSSProperties}
        >
          {seq.steps.map((step, i) => {
            const Icon = KIND_ICON[kindOf(step.type)]
            const done = step.state === "done"
            const isCurrent = step.state === "current"
            const due = isCurrent && seq.dueNow
            return (
              <li
                key={i}
                data-step-state={step.state}
                className={cn(
                  "relative grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3",
                  "before:absolute before:left-[19px] before:-top-6 before:h-7 before:w-[3px] first:before:hidden",
                  done || isCurrent ? "before:bg-emerald-600" : "before:bg-border",
                  line && "@[560px]:block @[560px]:px-1.5 @[560px]:text-center @[560px]:before:left-auto @[560px]:before:right-1/2 @[560px]:before:top-[18.5px] @[560px]:before:h-[3px] @[560px]:before:w-full",
                )}
              >
                <span
                  className={cn(
                    "relative z-[1] grid h-10 w-10 place-items-center rounded-full border-2 bg-card",
                    line && "@[560px]:mx-auto @[560px]:mb-1.5",
                    done ? "border-emerald-700 bg-emerald-700 text-white"
                      : due ? "border-primary bg-primary text-primary-foreground ring-[6px] ring-primary/20"
                        : isCurrent ? "border-primary text-primary" : "border-border text-muted-foreground",
                  )}
                >
                  {done ? <Check className="h-[18px] w-[18px]" aria-hidden="true" /> : <Icon className="h-[18px] w-[18px]" aria-hidden="true" />}
                </span>
                <span className="block text-sm font-semibold leading-snug">{kindWord(step)}</span>
                <span className={cn("block text-[13px]", late > 0 && isCurrent ? "font-bold text-red-700 dark:text-red-400" : due ? "font-bold text-primary" : "text-muted-foreground")}>
                  {done ? resultWord(step) : late > 0 && isCurrent ? t("late", { days: late }) : isCurrent || step.state === "next" ? shortDay(step.plannedAt) : "—"}
                </span>
              </li>
            )
          })}
        </ol>

        {now && current && (
          <div className="space-y-3.5 rounded-xl border border-primary/30 bg-primary/5 p-4 @[560px]:p-[18px]" data-touch-now={kind}>
            <div>
              <p className={cn("text-[13.5px] font-bold", late > 0 ? "text-red-700 dark:text-red-400" : "text-primary")}>
                {late > 0 ? t("late", { days: late }) : capital(day(current.plannedAt), locale)}
              </p>
              <h4 className="text-lg font-semibold leading-snug">{t(`doTitle.${kind}` as "doTitle.email", { name: person?.name ?? "" })}</h4>
              {kind !== "email" && current.subject && <p className="mt-0.5 text-sm text-muted-foreground">{fillVars(current.subject, touch)}</p>}
            </div>

            {kind === "call" && (
              <>
                {person?.phone
                  ? <a href={`tel:${person.phone}`} className="inline-flex items-center gap-2 text-[17px] font-bold hover:underline"><Phone className="h-4 w-4" aria-hidden="true" />{person.phone}</a>
                  : <p className="text-sm text-destructive">{t("noPhone")}</p>}
                {text && <div className="whitespace-pre-line rounded-[10px] border bg-card px-3 py-2.5 text-[15px]"><span className="mb-0.5 block text-[13px] text-muted-foreground">{t("textOf.call")}</span>{text}</div>}
                <div>
                  <p className="mb-2 text-[15px] font-bold">{t("howCall")}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button className="h-11 max-sm:w-full" disabled={off} onClick={() => void complete(seq, "done")}>{lastStep ? t("talkedLast") : t("talked")}</Button>
                    <Button variant="outline" className="h-11 max-sm:w-full" disabled={off} onClick={() => void complete(seq, "no_answer")}>{t("noAnswer")}</Button>
                    <Button variant="outline" className="h-11 max-sm:w-full" disabled={off} onClick={() => void complete(seq, "agreed")}>{t("agreed")}</Button>
                  </div>
                </div>
              </>
            )}
            {kind === "email" && (
              <LetterTouch
                key={`${seq.enrollmentId}:${seq.currentStep}`}
                touch={touch}
                disabled={off}
                onSent={() => { toast(t("result.letterSent"), PLAIN); void changed() }}
                onMarkSent={() => void complete(seq, "done")}
              />
            )}
            {(kind === "whatsapp" || kind === "sms") && (
              <MessageTouch key={`${seq.enrollmentId}:${seq.currentStep}`} kind={kind} phone={person?.phone ?? null} text={text} disabled={off} onDone={() => void complete(seq, "done")} />
            )}
            {kind === "task" && (
              <>
                {text && <div className="whitespace-pre-line rounded-[10px] border bg-card px-3 py-2.5 text-[15px]">{text}</div>}
                <div className="flex flex-wrap gap-2">
                  <Button className="h-11 max-sm:w-full" disabled={off} onClick={() => void complete(seq, "done")}>{t("done")}</Button>
                  {isDeal && lastStep && !props.closed && props.onCloseDeal && (
                    <Button variant="outline" className="h-11 max-sm:w-full" disabled={off} onClick={props.onCloseDeal}>{t("closeDeal")}</Button>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {active && !now && current && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/50 p-4 @[560px]:p-[18px]">
            <div className="min-w-0 flex-1 basis-[260px]">
              <h4 className="text-lg font-semibold leading-snug">{t("noneToday")}</h4>
              <p className="mt-1 text-[15px] text-muted-foreground">{t("next", { kind: kindWord(current).toLocaleLowerCase(locale), day: day(current.plannedAt) })}</p>
            </div>
            <Button variant="outline" className="h-11" onClick={() => setEarly(seq.enrollmentId)}>{t("doNow")}</Button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 text-[13.5px] text-muted-foreground">
          <span>{seq.ownerName ? t("doneBy", { name: seq.ownerName }) : t("ownerNone")}</span>
          {askStop === seq.enrollmentId ? (
            <span className="flex flex-wrap items-center gap-2">
              <span>{t("confirmStop")}</span>
              <Button size="sm" variant="destructive" disabled={off} onClick={() => void patch(seq, { status: "stopped" }, t("ended.manual"))}>{t("yesStop")}</Button>
              <Button size="sm" variant="ghost" onClick={() => setAskStop(null)}>{t("cancel")}</Button>
            </span>
          ) : (
            <span className="-mx-2 flex flex-wrap">
              {seq.canUndo && <Button size="sm" variant="ghost" disabled={off} onClick={() => void undo(seq)}>{t("undoLast")}</Button>}
              {seq.status === "paused" && <Button size="sm" variant="ghost" disabled={off} onClick={() => void patch(seq, { status: "active" })}>{t("resume")}</Button>}
              {now && (
                <>
                  <Hint text={t("snoozeHint")}><Button size="sm" variant="ghost" disabled={off} onClick={() => void patch(seq, { snoozeDays: 1 }, t("moved"))}>{t("snooze")}</Button></Hint>
                  <Hint text={t("skipHint")}><Button size="sm" variant="ghost" disabled={off} onClick={() => void complete(seq, "skipped")}>{t("skip")}</Button></Hint>
                </>
              )}
              <Hint text={t("repliedHint")}><Button size="sm" variant="ghost" disabled={off} onClick={() => void patch(seq, { status: "stopped", reason: "replied" }, t("ended.replied"))}>{t("replied")}</Button></Hint>
              <Button size="sm" variant="ghost" disabled={off} onClick={() => setAskStop(seq.enrollmentId)}>{t("stop")}</Button>
            </span>
          )}
        </div>
      </div>
    )
  }

  const renderFinished = (seq: EntitySequence) => {
    const made = seq.steps.filter((step) => step.state === "done")
    const how = seq.status === "completed" ? "completed" : (ENDINGS as readonly string[]).includes(seq.exitReason ?? "") ? seq.exitReason! : "other"
    return (
      <div className="space-y-4" data-person-sequence={seq.enrollmentId} data-sequence-ended={how}>
        <div className="flex items-start gap-3.5">
          <span className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400"><Check className="h-[22px] w-[22px]" aria-hidden="true" /></span>
          <div className="min-w-0">
            <p className="text-[13px] font-bold text-primary">{t("label")}: {seq.sequenceName}</p>
            <h3 className="mt-0.5 text-xl font-semibold leading-tight tracking-tight">{t(`ended.${how}` as never)}</h3>
            <p className="mt-1 text-[15px] text-muted-foreground">{seq.endedAt ? `${date(seq.endedAt)}. ` : ""}{t("endedHint")}</p>
          </div>
        </div>
        {made.length > 0 && (
          <ul>
            {made.map((step, i) => (
              <li key={i} className="flex flex-wrap gap-x-3 gap-y-0.5 border-t py-2.5 text-sm">
                <span className="w-28 shrink-0 text-muted-foreground">{step.doneAt ? date(step.doneAt) : "—"}</span>
                <span className="min-w-0 flex-1 basis-[180px] font-semibold">{kindWord(step)}{step.subject ? `: ${fillVars(step.subject, { enrollmentId: "", entityName: person?.name ?? "", entityCompany: person?.company ?? null, entityEmail: null, stepSubject: null, stepBody: null })}` : ""}</span>
                <span className="text-muted-foreground">{resultWord(step)}</span>
              </li>
            ))}
          </ul>
        )}
        {(seq.canUndo || (isDeal && props.canStart && !props.closed && data.plans.length > 0)) && (
          <div className="flex flex-wrap gap-2">
            {isDeal && props.canStart && !props.closed && data.plans.length > 0 && <Button className="h-11" onClick={() => { setPicking(true); fold(false) }}>{t("newPlan")}</Button>}
            {seq.canUndo && <Button variant="outline" className="h-11" disabled={busy === seq.enrollmentId} onClick={() => void undo(seq)}>{t("undo")}</Button>}
          </div>
        )}
      </div>
    )
  }

  const renderPicker = () => {
    if (!person) {
      return <div className="space-y-1">{label}<p className="text-sm text-muted-foreground" data-deal-no-contact="">{t("noContact")}</p></div>
    }
    if (folded) {
      return (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">{label}<p className="text-base font-semibold">{t("keepInTouch", { name: person.name })}</p></div>
          <Button variant="outline" className="h-10" aria-expanded={false} onClick={() => fold(false)}>{t("choosePlan")}</Button>
        </div>
      )
    }
    const auto = data.autoStarts.filter((row) => row.stage || row.quote)
    return (
      <div className="space-y-[18px]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {label}
            <h3 className="mt-0.5 text-xl font-semibold leading-tight tracking-tight">{t("keepInTouch", { name: person.name })}</h3>
            <p className="mt-1 max-w-[68ch] text-[15px] text-muted-foreground">{t("intro")}</p>
          </div>
          {picking
            ? <Button variant="ghost" size="sm" onClick={() => setPicking(false)}>{t("cancel")}</Button>
            : <Button variant="ghost" size="sm" aria-expanded onClick={() => fold(true)}>{t("hide")}</Button>}
        </div>
        {last && !finished && <p className="text-sm text-muted-foreground">{t("lastEnded", { name: last.sequenceName })}</p>}
        <DealPlanPicker plans={data.plans} timeZone={data.timeZone} person={person} owner={data.owner?.name ?? null} busy={busy === "start"} error={startNote} onStart={(plan, autoStart) => void start(plan, autoStart)} />
        {auto.length > 0 && (
          <ul className="space-y-1 text-[13px] text-muted-foreground" data-auto-starts="">
            {auto.map((row, i) => (
              <li key={i}>
                {row.stage && t("autoStage", { name: row.name, stage: stageLabel(row.stage, row.stageName) })}
                {row.stage && row.quote && " "}
                {row.quote && t("autoQuote", { name: row.name })}
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }

  return (
    <section data-person-sequences={key} className="rounded-xl border-[1.5px] border-primary/30 bg-card p-4 shadow-[0_1px_3px_rgba(0,0,0,0.05)] sm:p-5">
      <div className="space-y-6 @container">
        {live.map(renderLive)}
        {live.length === 0 && (finished && !picking ? renderFinished(finished) : isDeal ? renderPicker() : null)}
        {failed && <p className="text-sm text-destructive">{t("actionFailed")}</p>}
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      </div>
    </section>
  )
}
