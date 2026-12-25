"use client"

/**
 * One thing to do now, why, and one filled button; the rest wait under it. A call is followed here to its end: how to
 * call, then «Danışdıq» or «Götürmədi», then what was agreed — in presses, with a note only if one is wanted.
 */
import { useEffect, useRef, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, Loader2, PartyPopper, Phone, PhoneMissed } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { Chip, sendJson, useMoments } from "./kit"

export interface StepView {
  id: string
  title: string
  /** The customer's own words. */
  quote?: string | null
  why: string
  go: string
  short: string
  icon: ReactNode
  run: () => void
}

export type OutcomeCode = "sorry" | "willFix" | "unhappy" | "refund" | "agrees" | "discount" | "boss" | "later" | "willPay" | "needsTime" | "disputes" | "interested" | "potential" | "sold" | "notSold" | "noResult" | "askedPrice" | "callLater" | "notInterested"

const BOX = "flex min-w-0 flex-col justify-center gap-3 rounded-2xl border border-orange-200 bg-orange-50 p-5 sm:p-6 dark:border-orange-500/25 dark:bg-orange-500/10"
const KICKER = "text-sm font-semibold text-orange-800 dark:text-orange-300"

export function MainStep({ steps, done, doneTitle }: { steps: readonly StepView[]; done: string; doneTitle?: string }) {
  const t = useTranslations("personCard")
  const step = steps[0]
  if (!step) {
    return (
      <section data-testid="card-step" data-step="none" className="flex min-w-0 flex-col justify-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 sm:p-6 dark:border-emerald-500/25 dark:bg-emerald-500/10">
        <PartyPopper aria-hidden className="h-7 w-7 text-emerald-700 dark:text-emerald-300" />
        <h2 className="text-xl font-bold leading-snug">{doneTitle ?? t("step.doneTitle")}</h2>
        <p className="text-[15px] text-muted-foreground">{done}</p>
      </section>
    )
  }
  return (
    <section data-testid="card-step" data-step={step.id} className={BOX}>
      <span className={KICKER}>{t("step.kicker")}</span>
      <h2 className="text-xl font-bold leading-snug sm:text-2xl">{step.title}</h2>
      {step.quote && <p className="border-l-4 border-orange-300 pl-3 text-[15px] italic leading-relaxed [overflow-wrap:anywhere] dark:border-orange-500/50">«{step.quote}»</p>}
      <p className="max-w-[60ch] text-[15px] leading-relaxed text-muted-foreground">{step.why}</p>
      <div><Button size="lg" data-testid="card-step-go" onClick={step.run} className="h-12 gap-2 px-6 text-base [&_svg]:size-5">{step.icon}{step.go}</Button></div>
      {steps.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-sm text-muted-foreground">{t("step.then")}</span>
          {steps.slice(1).map((next) => <Chip key={next.id} icon={next.icon} hint={t("step.thenHint")} onClick={next.run} testId={`card-then-${next.id}`}>{next.short}</Chip>)}
        </div>
      )}
    </section>
  )
}

export interface CallTarget { kind: "contact" | "lead"; id: string; name: string }

/** Tomorrow at ten is a working hour; an hour from now after nine in the evening is not offered. */
function callBackTimes(now: Date): Array<{ key: "inHour" | "evening" | "tomorrow"; at: Date }> {
  const inHour = new Date(now.getTime() + 3_600_000)
  const evening = new Date(now); evening.setHours(18, 0, 0, 0)
  const tomorrow = new Date(now); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(10, 0, 0, 0)
  return [
    ...(inHour.getHours() < 21 && inHour.getDate() === now.getDate() ? [{ key: "inHour" as const, at: inHour }] : []),
    ...(evening.getTime() - now.getTime() > 90 * 60_000 ? [{ key: "evening" as const, at: evening }] : []),
    { key: "tomorrow" as const, at: tomorrow },
  ]
}

export function CallPanel({ target, phones, ways, outcomes, oneOf, userId, mayTask, also, look = "step", onClose, onSaved }: {
  target: CallTarget
  phones: readonly string[]
  /** The company's own telephony, when it has one: the browser and the station. */
  ways?: ReactNode
  outcomes: readonly OutcomeCode[]
  /** Outcomes of which only one can be true: choosing one lets the other go. */
  oneOf?: readonly OutcomeCode[]
  userId?: string | null
  mayTask: boolean
  /** What else the result changes, after the talk is written down (a lead's stage). */
  also?: (result: { talked: boolean; outcomes: readonly OutcomeCode[]; words: string }) => Promise<unknown>
  /** `panel` — an ordinary panel standing on the lead's dark band. */
  look?: "step" | "panel"
  onClose: () => void
  onSaved: () => void
}) {
  const t = useTranslations("personCard")
  const { moment } = useMoments()
  const [part, setPart] = useState<"dial" | "talked" | "missed">("dial")
  const [picked, setPicked] = useState<OutcomeCode[]>([])
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLElement>(null)
  useEffect(() => { box.current?.scrollIntoView?.({ block: "nearest" }) }, [part])

  const about = { relatedType: target.kind, relatedId: target.id, ...(target.kind === "contact" ? { contactId: target.id } : {}) }
  const write = async (body: Record<string, unknown>, said: string, after?: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await sendJson("/api/v1/activities", "POST", { ...about, ...body })
      await after?.()
      toast.success(said)
      onSaved()
    } catch { toast.error(t("w.failed")) } finally { setBusy(false) }
  }
  const spoken = picked.length ? picked.map((code) => t(`out.${code}`)).join(" · ") : t("call.subject")
  const pick = (code: OutcomeCode) => setPicked((now) => (now.includes(code) ? now.filter((one) => one !== code) : [...now.filter((one) => !(oneOf?.includes(code) && oneOf.includes(one))), code]))
  const saveTalk = () => write({ type: "call", subject: spoken, description: note.trim() || undefined }, t("call.saved"), also && (() => also({ talked: true, outcomes: picked, words: note.trim() || spoken })))
  // Nobody picked up: that is a note, not a talk — the card goes on asking for the call, and a task brings it back in time.
  const saveMissed = (at: Date | null) => write(
    { type: "note", subject: t("call.missedSubject") },
    at ? t("call.missedSaved", { when: moment(at.toISOString()) }) : t("call.missedSubject"),
    async () => {
      if (at) await sendJson("/api/v1/tasks", "POST", { title: t("call.missedTask", { name: target.name }).slice(0, 200), dueDate: at.toISOString(), remindAt: at.toISOString(), relatedType: target.kind, relatedId: target.id, ...(userId ? { assignedTo: userId } : {}) })
      await also?.({ talked: false, outcomes: [], words: t("call.missedSubject") })
    },
  )

  const back = <button type="button" onClick={() => (part === "dial" ? onClose() : setPart("dial"))} className="inline-flex w-fit items-center gap-1.5 rounded text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ArrowLeft aria-hidden className="h-4 w-4" />{t("call.back")}</button>
  return (
    <section ref={box} data-testid="card-call" data-part={part} className={look === "panel" ? "flex min-w-0 flex-col gap-3 rounded-2xl bg-card p-4 text-card-foreground sm:p-5" : BOX}>
      {part === "dial" && (
        <>
          {/* On the lead's band the name already stands above: the question itself is the heading. */}
          {look === "panel" ? <h2 className="text-xl font-bold leading-snug sm:text-2xl">{t(phones.length > 0 ? "call.how" : "call.kicker")}</h2> : <><span className={KICKER}>{t("call.kicker")}</span><h2 className="text-xl font-bold leading-snug sm:text-2xl">{target.name}</h2></>}
          {phones.length === 0 ? <p className="text-[15px] text-muted-foreground">{t("call.noPhone")}</p> : (
            <>
              {look !== "panel" && <p className="text-sm text-muted-foreground">{t("call.how")}</p>}
              <div className="flex flex-wrap items-center gap-2">
                {ways}
                {phones.map((phone) => (
                  <Button key={phone} asChild variant="outline" size="lg" className="h-11 gap-2 px-4"><a href={`tel:${phone.replace(/[^\d+]/g, "")}`} data-testid="card-call-phone"><Phone aria-hidden className="h-4 w-4" />{phones.length > 1 || !ways ? phone : `${t("call.phone")}: ${phone}`}</a></Button>
                ))}
              </div>
              <p className="pt-1 text-sm text-muted-foreground">{t("call.after")}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="lg" data-testid="card-talked" onClick={() => setPart("talked")} className="h-12 gap-2 px-6 text-base"><Check aria-hidden className="h-5 w-5" />{t("call.talked")}</Button>
                <Button size="lg" variant="outline" data-testid="card-missed" onClick={() => setPart("missed")} className="h-12 gap-2 px-5 text-base"><PhoneMissed aria-hidden className="h-5 w-5" />{t("call.missed")}</Button>
              </div>
            </>
          )}
        </>
      )}
      {part === "talked" && (
        <>
          <h2 className="text-xl font-bold leading-snug sm:text-2xl">{t("call.whatTitle")}</h2>
          <p className="text-sm text-muted-foreground">{t("call.whatHint")}</p>
          <div className="flex flex-wrap gap-2">
            {outcomes.map((code) => (
              <Chip key={code} testId={`card-out-${code}`} pressed={picked.includes(code)} icon={picked.includes(code) ? <Check aria-hidden /> : undefined} onClick={() => pick(code)}>{t(`out.${code}`)}</Chip>
            ))}
          </div>
          <Textarea aria-label={t("call.note")} placeholder={t("call.note")} value={note} onChange={(event) => setNote(event.target.value)} rows={2} className="bg-card text-[15px]" />
          <div><Button size="lg" data-testid="card-talk-save" disabled={busy} onClick={() => void saveTalk()} className="h-12 gap-2 px-6 text-base">{busy && <Loader2 aria-hidden className="h-5 w-5 animate-spin" />}{t("call.save")}</Button></div>
        </>
      )}
      {part === "missed" && (
        <>
          <h2 className="text-xl font-bold leading-snug sm:text-2xl">{mayTask ? t("call.missedTitle") : t("call.missedSubject")}</h2>
          {mayTask && <p className="text-sm text-muted-foreground">{t("call.missedHint")}</p>}
          <div className="flex flex-wrap gap-2">
            {mayTask && callBackTimes(new Date()).map(({ key, at }) => <Chip key={key} testId={`card-back-${key}`} disabled={busy} onClick={() => void saveMissed(at)}>{t(`call.${key}`)}</Chip>)}
            <Chip testId="card-back-none" disabled={busy} onClick={() => void saveMissed(null)}>{mayTask ? t("call.missedOnly") : t("call.save")}</Chip>
          </div>
        </>
      )}
      <div className={cn(phones.length > 0 && "pt-1")}>{back}</div>
    </section>
  )
}
