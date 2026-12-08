"use client"

/**
 * «Сценарий продаж» on a person's card and on a deal (owner 2026-12-08, mockup «Ssenari kartda,
 * sövdələşmədə və menyuda» — «Давай, делай»).
 *
 * Which sequence the person is in, every step with its day, and the touch to do now — closed right
 * here with the queue's own routes: an email is written in the queue's composer and sent from the
 * organization's mail, a call is «Поговорил» / «Не ответил», WhatsApp and SMS open the manager's own
 * app with the step's text and then «Отправил». On a deal the block also starts a sequence for the
 * deal's contact, and says which sequences start there by themselves.
 */
import { useCallback, useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/hint"
import { cn } from "@/lib/utils"
import { formatDate } from "@/lib/format-date"
import { useStageLabel } from "@/lib/status-labels"
import { EmailComposer, fillVars } from "@/components/sequences/email-composer"
import { announceSequenceTouchesChanged } from "@/lib/client/sequence-touch-events"
import type { EntitySequence } from "@/lib/sequence-entity-view"
import { Zap, Mail, Phone, MessageCircle, MessageSquare, CheckSquare, Check } from "lucide-react"

type Person = { name: string; company: string | null; email: string | null; phone: string | null }
type Loaded = {
  person: Person | null
  sequences: EntitySequence[]
  owner: { id: string; name: string | null } | null
  autoStarts: { name: string; stage: string | null; stageName?: string | null; quote: boolean }[]
}

type Props =
  | { mode: "entity"; entityType: "lead" | "contact"; entityId: string; reloadToken?: number | string }
  | { mode: "deal"; dealId: string; reloadToken?: number | string; canStart: boolean }

const KIND_ICON: Record<string, typeof Mail> = { email: Mail, call: Phone, whatsapp: MessageCircle, sms: MessageSquare, task: CheckSquare }
const KINDS = ["email", "call", "whatsapp", "sms", "task"] as const
const kindOf = (type: string) => ((KINDS as readonly string[]).includes(type) ? type : "task") as (typeof KINDS)[number]
const STOP_REASONS = ["replied", "meeting_booked", "deal_closed", "manual", "opted_out"] as const

export function PersonSequenceCard(props: Props) {
  const t = useTranslations("sequencesPage.personCard")
  const stageLabel = useStageLabel()
  const locale = useLocale()
  const [data, setData] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [early, setEarly] = useState<Record<string, boolean>>({})
  const [opened, setOpened] = useState<Record<string, boolean>>({})
  const [askStop, setAskStop] = useState<string | null>(null)
  const [composer, setComposer] = useState<EntitySequence | null>(null)
  const [picking, setPicking] = useState(false)
  const [choices, setChoices] = useState<{ id: string; name: string; steps: { type: string }[] }[] | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [startNote, setStartNote] = useState("")

  const key = props.mode === "entity" ? `${props.entityType}:${props.entityId}` : `deal:${props.dealId}`
  const load = useCallback(async () => {
    const tz = new Date().getTimezoneOffset()
    const url = props.mode === "entity"
      ? `/api/v1/sequences/for-entity?entityType=${props.entityType}&entityId=${encodeURIComponent(props.entityId)}&tzOffset=${tz}`
      : `/api/v1/sequences/for-deal?dealId=${encodeURIComponent(props.dealId)}&tzOffset=${tz}`
    try {
      const res = await fetch(url)
      const body = await res.json().catch(() => null)
      if (!res.ok || !body?.success) { setFailed(true); return }
      setFailed(false)
      const sequences = Array.isArray(body.data?.sequences) ? body.data.sequences : []
      if (props.mode === "entity") {
        setData({ person: body.data?.entity ?? null, sequences, owner: null, autoStarts: [] })
      } else {
        setData({ person: body.data?.contact ?? null, sequences, owner: body.data?.owner ?? null, autoStarts: Array.isArray(body.data?.autoStarts) ? body.data.autoStarts : [] })
      }
    } catch {
      setFailed(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  // Read again when the page says the person or the deal changed (the deal moved to a stage that starts a
  // sequence, a sequence was added from the header): the menu's number is told, as after a touch closed here.
  const [firstToken] = useState(props.reloadToken)
  useEffect(() => {
    void load().then(() => { if (props.reloadToken !== firstToken) announceSequenceTouchesChanged() })
  }, [load, props.reloadToken, firstToken])

  const changed = async () => {
    await load()
    announceSequenceTouchesChanged()
  }

  const act = async (seq: EntitySequence, run: () => Promise<Response>) => {
    setBusy(seq.enrollmentId)
    setError("")
    try {
      const res = await run()
      if (!res.ok) setError(t("actionFailed"))
      await changed()
    } catch {
      setError(t("actionFailed"))
    } finally {
      setBusy(null)
    }
  }
  const complete = (seq: EntitySequence, outcome: "done" | "no_answer" | "skipped") =>
    act(seq, () => fetch(`/api/v1/sequences/enrollments/${seq.enrollmentId}/complete-step`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ outcome }),
    }))
  const patch = (seq: EntitySequence, body: Record<string, unknown>) =>
    act(seq, () => fetch(`/api/v1/sequences/${seq.sequenceId}/enrollments/${seq.enrollmentId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }))

  const openPicker = async () => {
    setPicking(true)
    setStartNote("")
    if (choices) return
    try {
      const res = await fetch("/api/v1/sequences?isActive=true")
      const body = await res.json().catch(() => null)
      const list = (body?.data ?? []) as { id: string; name: string; isActive: boolean; steps: { type: string }[] }[]
      const usable = list.filter((s) => s.isActive && s.steps.length > 0)
      setChoices(usable)
      setChosen(usable[0]?.id ?? null)
    } catch {
      setChoices([])
    }
  }
  const start = async () => {
    if (props.mode !== "deal" || !chosen) return
    setBusy("start")
    setStartNote("")
    try {
      const res = await fetch(`/api/v1/sequences/${chosen}/enroll`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dealId: props.dealId }),
      })
      const body = await res.json().catch(() => ({}))
      if (res.status === 409 && body.blockedByOtherSequence) {
        setStartNote(t("blocked", { name: body.data?.sequence?.name ?? "—" }))
      } else if (res.status === 409) {
        setStartNote(t("already"))
      } else if (!res.ok) {
        setStartNote(t("actionFailed"))
      } else {
        setPicking(false)
        await changed()
      }
    } catch {
      setStartNote(t("actionFailed"))
    } finally {
      setBusy(null)
    }
  }

  if (failed && !data) return null
  if (!data) return null
  const live = data.sequences.filter((s) => s.status === "active" || s.status === "paused")
  const ended = live.length === 0 ? data.sequences[0] ?? null : null
  if (props.mode === "entity" && data.sequences.length === 0) return null

  const day = (iso: string | null) => (iso ? formatDate(iso, locale, { day: "numeric", month: "short" }) : "—")
  const person = data.person

  const statusOf = (seq: EntitySequence) => {
    if (seq.status === "paused") return t("paused")
    if (seq.status === "completed") return t("completed")
    if (seq.status === "stopped") {
      const reason = (STOP_REASONS as readonly string[]).includes(seq.exitReason ?? "") ? seq.exitReason! : "other"
      return t(`stopped.${reason}` as never)
    }
    return t("stepOf", { current: Math.min(seq.currentStep + 1, seq.stepCount), total: seq.stepCount })
  }

  const renderSequence = (seq: EntitySequence) => {
    const current = seq.steps[seq.currentStep]
    const isLive = seq.status === "active" && !!current
    const now = isLive && (seq.dueNow || early[seq.enrollmentId])
    const kind = current ? kindOf(current.type) : "task"
    const KindIcon = KIND_ICON[kind]
    const touch = {
      enrollmentId: seq.enrollmentId,
      entityName: person?.name ?? "",
      entityCompany: person?.company ?? null,
      entityEmail: person?.email ?? null,
      stepSubject: current?.subject ?? null,
      stepBody: current?.body ?? null,
    }
    const text = current?.body ? fillVars(current.body, touch) : ""
    const digits = person?.phone ? person.phone.replace(/[^\d]/g, "") : ""
    const appHref = kind === "whatsapp"
      ? `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`
      : `sms:${person?.phone ?? ""}${text ? `?body=${encodeURIComponent(text)}` : ""}`
    const off = busy === seq.enrollmentId

    return (
      <div key={seq.enrollmentId} data-person-sequence={seq.enrollmentId} className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-primary flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5" aria-hidden="true" /> {t("label")}
            </p>
            <p className="mt-0.5 text-base font-semibold">{seq.sequenceName}</p>
          </div>
          <span className={cn(
            "rounded-full px-2.5 py-1 text-xs font-semibold",
            seq.status === "stopped" ? "bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300"
              : seq.status === "completed" ? "bg-green-50 text-green-700 dark:bg-green-950/30 dark:text-green-300"
              : seq.status === "paused" ? "bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300"
              : "bg-muted text-foreground",
          )}>{statusOf(seq)}</span>
        </div>

        <ol className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" aria-label={t("stepsLabel")}>
          {seq.steps.map((step, i) => {
            const Icon = KIND_ICON[kindOf(step.type)]
            return (
              <li
                key={i}
                data-step-state={step.state}
                className={cn(
                  "min-w-0 rounded-lg border px-2.5 py-2",
                  step.state === "done" && "border-green-200 bg-green-50 text-green-800 dark:border-green-900/50 dark:bg-green-950/20 dark:text-green-300",
                  step.state === "current" && "border-primary bg-primary/5 text-foreground",
                  step.state === "next" && "border-border bg-background text-muted-foreground",
                  step.state === "off" && "border-border bg-muted/40 text-muted-foreground/70",
                )}
              >
                <p className="flex items-center gap-1 text-xs font-semibold">
                  {step.state === "done" ? <Check className="h-3 w-3" aria-hidden="true" /> : <Icon className="h-3 w-3" aria-hidden="true" />}
                  <span className="truncate">{t(`kind.${kindOf(step.type)}` as never)}</span>
                </p>
                <p className="mt-0.5 text-[11px]">
                  {step.state === "done" ? t("doneStep")
                    : step.state === "current" ? (seq.overdue ? t("overdue") : seq.dueNow ? t("today") : day(step.plannedAt))
                    : step.state === "next" ? day(step.plannedAt) : "—"}
                </p>
              </li>
            )
          })}
        </ol>

        {isLive && now && (
          <div className="space-y-3 rounded-xl bg-primary/5 p-4" data-touch-now="">
            <div>
              <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                <KindIcon className="h-4 w-4 text-primary" aria-hidden="true" />
                {t(`doTitle.${kind}` as "doTitle.email", { name: person?.name ?? "" })}
                {seq.overdue && <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:bg-red-950/30 dark:text-red-300">{t("overdue")}</span>}
              </p>
              {current?.subject && <p className="mt-1 text-sm text-muted-foreground">{fillVars(current.subject, touch)}</p>}
              {(kind === "call" || kind === "whatsapp" || kind === "sms") && (
                <p className="mt-1 text-sm">
                  {person?.phone
                    ? (kind === "call" ? <a href={`tel:${person.phone}`} className="text-primary hover:underline">{person.phone}</a> : person.phone)
                    : <span className="text-destructive">{t("noPhone")}</span>}
                </p>
              )}
              {kind === "email" && !person?.email && <p className="mt-1 text-sm text-destructive">{t("noEmail")}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              {kind === "email" && (
                <Button size="sm" disabled={off} onClick={() => setComposer(seq)}>{t("writeEmail")}</Button>
              )}
              {kind === "call" && (
                <>
                  <Button size="sm" disabled={off} onClick={() => complete(seq, "done")}>{t("talked")}</Button>
                  <Hint text={t("noAnswerHint")}>
                    <Button size="sm" variant="outline" disabled={off} onClick={() => complete(seq, "no_answer")}>{t("noAnswer")}</Button>
                  </Hint>
                </>
              )}
              {(kind === "whatsapp" || kind === "sms") && (
                opened[seq.enrollmentId] || !digits
                  ? <Button size="sm" disabled={off} onClick={() => complete(seq, "done")}>{t("sent")}</Button>
                  : (
                    <a
                      href={appHref}
                      target={kind === "whatsapp" ? "_blank" : undefined}
                      rel="noopener noreferrer"
                      onClick={() => setOpened((o) => ({ ...o, [seq.enrollmentId]: true }))}
                      className="inline-flex h-9 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                      data-crm-button="default"
                    >
                      {kind === "whatsapp" ? t("openWhatsApp") : t("openSms")}
                    </a>
                  )
              )}
              {kind === "task" && (
                <Button size="sm" disabled={off} onClick={() => complete(seq, "done")}>{t("done")}</Button>
              )}
              <Hint text={t("snoozeHint")}>
                <Button size="sm" variant="outline" disabled={off} onClick={() => patch(seq, { snoozeDays: 1 })}>{t("snooze")}</Button>
              </Hint>
              <Hint text={t("skipHint")}>
                <Button size="sm" variant="ghost" disabled={off} onClick={() => complete(seq, "skipped")}>{t("skip")}</Button>
              </Hint>
            </div>
          </div>
        )}

        {isLive && !now && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/50 p-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold">{t("noneToday")}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {t("next", { kind: t(`kind.${kind}` as never), date: day(current?.plannedAt ?? null) })}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => setEarly((e) => ({ ...e, [seq.enrollmentId]: true }))}>{t("doNow")}</Button>
          </div>
        )}

        {(seq.status === "active" || seq.status === "paused") && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <p className="text-xs text-muted-foreground">
              {seq.ownerName ? t("owner", { name: seq.ownerName }) : t("ownerNone")} · {t("replyNote")}
            </p>
            {askStop === seq.enrollmentId ? (
              <span className="flex flex-wrap items-center gap-2 text-sm">
                <span>{t("confirmStop")}</span>
                <Button size="sm" variant="destructive" disabled={off} onClick={() => { setAskStop(null); void patch(seq, { status: "stopped" }) }}>{t("yesStop")}</Button>
                <Button size="sm" variant="ghost" onClick={() => setAskStop(null)}>{t("cancel")}</Button>
              </span>
            ) : (
              <span className="flex flex-wrap gap-1">
                {seq.status === "paused" && (
                  <Button size="sm" variant="outline" disabled={off} onClick={() => patch(seq, { status: "active" })}>{t("resume")}</Button>
                )}
                <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setAskStop(seq.enrollmentId)}>{t("stop")}</Button>
              </span>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <section data-person-sequences={key} className="rounded-xl border-2 border-primary/30 bg-card p-5 space-y-5">
      {live.map(renderSequence)}
      {props.mode === "entity" && ended && renderSequence(ended)}

      {props.mode === "deal" && live.length === 0 && (
        <div className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary flex items-center gap-1.5">
            <Zap className="h-3.5 w-3.5" aria-hidden="true" /> {t("label")}
          </p>
          {!person ? (
            <p className="text-sm text-muted-foreground" data-deal-no-contact="">{t("noContact")}</p>
          ) : (
            <>
              <p className="text-base font-semibold">{t("dealEmpty")}</p>
              <p className="text-sm text-muted-foreground">
                {data.owner?.name ? t("dealWho", { contact: person.name, owner: data.owner.name }) : t("dealWhoNoOwner", { contact: person.name })}
              </p>
              {ended && <p className="text-sm text-muted-foreground">{t("lastEnded", { name: ended.sequenceName, status: statusOf(ended) })}</p>}
              {data.autoStarts.length > 0 && (
                <ul className="space-y-1 rounded-lg bg-muted/50 px-3 py-2 text-sm text-muted-foreground" data-auto-starts="">
                  {data.autoStarts.map((a, i) => (
                    <li key={i}>
                      {a.stage && t("autoStage", { name: a.name, stage: stageLabel(a.stage, a.stageName) })}
                      {a.stage && a.quote && " "}
                      {a.quote && t("autoQuote", { name: a.name })}
                    </li>
                  ))}
                </ul>
              )}
              {props.canStart && !picking && (
                <Button onClick={openPicker}>{t("start")}</Button>
              )}
              {picking && (
                <div className="space-y-2" data-sequence-picker="">
                  <p className="text-sm font-semibold">{t("pickTitle")}</p>
                  {choices === null ? (
                    <p className="text-sm text-muted-foreground">…</p>
                  ) : choices.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("noSequences")}</p>
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {choices.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          aria-pressed={chosen === c.id}
                          onClick={() => setChosen(c.id)}
                          className={cn(
                            "rounded-lg border px-3 py-2.5 text-left transition-colors",
                            chosen === c.id ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                          )}
                        >
                          <span className="block text-sm font-semibold">{c.name}</span>
                          <span className="block text-xs text-muted-foreground">
                            {c.steps.map((s) => t(`kind.${kindOf(s.type)}` as never)).join(" → ")}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  {startNote && <p className="text-sm text-destructive">{startNote}</p>}
                  <div className="flex flex-wrap gap-2">
                    <Button disabled={!chosen || busy === "start"} onClick={start}>{t("startBtn")}</Button>
                    <Button variant="ghost" onClick={() => setPicking(false)}>{t("cancel")}</Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {error && <p className="text-sm text-destructive">{error}</p>}
      {composer && (
        <EmailComposer
          touch={{
            enrollmentId: composer.enrollmentId,
            entityName: person?.name ?? "",
            entityCompany: person?.company ?? null,
            entityEmail: person?.email ?? null,
            stepSubject: composer.steps[composer.currentStep]?.subject ?? null,
            stepBody: composer.steps[composer.currentStep]?.body ?? null,
          }}
          onClose={() => setComposer(null)}
          onSent={() => { setComposer(null); void changed() }}
          onMarkSent={() => { const seq = composer; setComposer(null); if (seq) void complete(seq, "done") }}
        />
      )}
    </section>
  )
}
