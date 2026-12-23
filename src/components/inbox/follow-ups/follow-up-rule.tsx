"use client"

/**
 * «Susan müştərilər» — the screen of the organization's one rule of reminders to a customer who went
 * silent after our answer (owner 2026-12-22, plan docs/module-plans/ai-agent-sales-gaps.md, step 3;
 * mock-up docs/mockups/ai-agent-sales-gaps). A tab of «Avtomatik cavablar».
 *
 * Top to bottom: the switch and what the rule is now; the channels; the steps — after how long, which
 * words, and under a step past Meta's 23 hours what it does instead (late-step.tsx); who gets the tasks;
 * what stops it; the sending hours. Beside them a made-up conversation that moves with the form.
 *
 * It reads and writes one thing: GET/PUT /api/v1/settings/inbox-follow-ups. Nothing is saved until
 * «Yadda saxla». What the form may hold is checked by the server's own function (`mergeFollowUpInput`)
 * before the request leaves, and a refusal is said at the step or field it is about. The example is
 * computed by lib/inbox/follow-ups-example from the same rules the pass over the database uses.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Check, Clock, Loader2, Lock, Plus, Trash2, UserRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { ChannelLogo } from "@/components/inbox/channel-logo"
import { ReplyTextEditor, type ReplyTextEditorHandle } from "@/components/inbox/saved-replies/reply-text-editor"
import { defaultLocale, locales, type Locale } from "@/i18n/routing"
import {
  AFTER_MAX_MINUTES,
  FOLLOW_UP_CHANNELS,
  FOLLOW_UP_LANGUAGES,
  STEPS_MAX,
  TEXT_MAX,
  channelHasWindow,
  hasFollowUpResults,
  isPastWindow,
  mergeFollowUpInput,
  notSentTotal,
  stepUsesText,
  type FollowUpChannel,
  type FollowUpInputProblem,
  type FollowUpLanguage,
  type FollowUpResults,
  type FollowUpRule,
  type FollowUpStep,
  type FollowUpStops,
} from "@/lib/inbox/follow-ups"
import { EXAMPLE_SCENARIOS, channelsPastWindow, followUpExample, type ExampleScenario } from "@/lib/inbox/follow-ups-example"
import { silentCustomerTaskNotice } from "@/lib/inbox/follow-ups-words"
import { pickTemplateLanguage, templateReminderText } from "@/lib/inbox/follow-ups-template"
import type { FollowUpOptions } from "@/lib/inbox/follow-ups-options"
import { templatePriceUsd, usdText } from "@/lib/whatsapp-price"
import { LateStep, type DraftLate } from "@/components/inbox/follow-ups/late-step"

const ENDPOINT = "/api/v1/settings/inbox-follow-ups"
const DEFAULT_ZONE = "Asia/Baku"
const CHANNEL_NAME: Record<FollowUpChannel, string> = {
  whatsapp: "WhatsApp", instagram: "Instagram", facebook: "Messenger", telegram: "Telegram", tiktok: "TikTok",
}
/** What a new step starts with. Azerbaijani whatever the screen's language: it is the Azerbaijani text. */
const STARTER_TEXTS = [
  "{{contact.first_name}}, sualınız qaldısa, buradayam.",
  "{{contact.first_name}}, hələ də maraqlanırsınız? Yazın, davam edək.",
  "{{contact.first_name}}, sizə necə kömək edə bilərik?",
  "{{contact.first_name}}, təklifimiz hələ qüvvədədir. Yazın, ətraflı danışaq.",
]
const HOURS_FROM = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, "0")}:00`)
const HOURS_TO = Array.from({ length: 24 }, (_, hour) => `${String(hour + 1).padStart(2, "0")}:00`)

type Loaded = FollowUpOptions & { rule: FollowUpRule; timeZone: string | null }
type Unit = "h" | "d"
type DraftStep = { key: string; n: number; unit: Unit; text: Record<FollowUpLanguage, string>; late: DraftLate }
type Draft = { enabled: boolean; channels: FollowUpChannel[]; steps: DraftStep[]; stops: FollowUpStops; from: string; to: string; taskPeople: string[] }
/** `time` — the refusal is about the step's hours or days; `late` — about what it does past Meta's window. */
type Problem = { where: "form" | "steps" | "hours" | "people"; step?: number; language?: FollowUpLanguage; time?: true; late?: true; text: string }

let keys = 0
const newKey = () => `step-${++keys}`
const minutesOf = (step: Pick<DraftStep, "n" | "unit">) => step.n * (step.unit === "d" ? 24 * 60 : 60)

const draftOf = (rule: FollowUpRule): Draft => ({
  enabled: rule.enabled,
  channels: FOLLOW_UP_CHANNELS.filter((channel) => rule.channels[channel]),
  steps: rule.steps.map((step) => ({
    key: newKey(),
    ...(step.afterMinutes % (24 * 60) === 0 ? { n: step.afterMinutes / (24 * 60), unit: "d" as const } : { n: Math.round(step.afterMinutes / 60), unit: "h" as const }),
    text: { ...step.text },
    late: { template: step.late?.template ?? null, task: step.late?.task ?? false },
  })),
  stops: { ...rule.stops },
  from: rule.hours.from,
  to: rule.hours.to,
  taskPeople: [...rule.taskPeople],
})

/** What is switched on under a step and can be seen there: a switch of a channel no longer ticked is not sent. */
function lateOf(step: DraftStep, channels: readonly FollowUpChannel[]): DraftLate | null {
  const past = channelsPastWindow(minutesOf(step), channels)
  const template = past.includes("whatsapp") ? step.late.template : null
  const task = past.length > 0 && step.late.task
  return template !== null || task ? { template, task } : null
}

const stepsOf = (draft: Draft): FollowUpStep[] =>
  draft.steps.map((step) => {
    const late = lateOf(step, draft.channels)
    return {
      afterMinutes: minutesOf(step), kind: "text",
      text: { az: step.text.az.trim(), ru: step.text.ru.trim(), en: step.text.en.trim() },
      ...(late ? { late } : {}),
    }
  })

const bodyOf = (draft: Draft) => ({
  enabled: draft.enabled,
  channels: draft.channels,
  steps: stepsOf(draft),
  stops: draft.stops,
  hours: { from: draft.from, to: draft.to },
  taskPeople: draft.taskPeople,
})

export function FollowUpRuleScreen() {
  const t = useTranslations("inboxFollowUps")
  const active = useLocale()
  const locale: Locale = (locales as readonly string[]).includes(active) ? (active as Locale) : defaultLocale
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loadError, setLoadError] = useState<"forbidden" | "failed" | null>(null)
  /** What the reminders did; null while unknown — the block is then simply not there. */
  const [results, setResults] = useState<FollowUpResults | null>(null)
  const [saving, setSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  /** Which language of each step is on screen. */
  const [shown, setShown] = useState<Record<string, FollowUpLanguage>>({})
  const [exampleChannel, setExampleChannel] = useState<FollowUpChannel | null>(null)
  const [scenario, setScenario] = useState<ExampleScenario>("silent")
  const editors = useRef(new Map<string, ReplyTextEditorHandle>())

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const res = await fetch(ENDPOINT, { cache: "no-store" })
      if (res.status === 403 || res.status === 401) return setLoadError("forbidden")
      if (!res.ok) return setLoadError("failed")
      const data = (await res.json()).data as Loaded
      setLoaded(data)
      setDraft(draftOf(data.rule))
    } catch {
      setLoadError("failed")
      return
    }
    // The result is read beside the rule and never holds the form back: without it the screen is whole.
    try {
      const res = await fetch(`${ENDPOINT}/results`, { cache: "no-store" })
      if (res.ok) setResults(((await res.json()) as { data?: FollowUpResults }).data ?? null)
    } catch {
      // No result block this time.
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const dirty = useMemo(
    () => !!draft && !!loaded && JSON.stringify(bodyOf(draft)) !== JSON.stringify(bodyOf(draftOf(loaded.rule))),
    [draft, loaded],
  )
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])

  const change = (patch: Partial<Draft>) => {
    setDraft((now) => (now ? { ...now, ...patch } : now))
    setProblem(null)
    setJustSaved(false)
  }
  const changeStep = (key: string, patch: Partial<DraftStep>) => {
    if (!draft) return
    change({ steps: draft.steps.map((step) => (step.key === key ? { ...step, ...patch } : step)) })
  }

  /** The refusal in the reader's words, at the place it is about. The same codes the server answers with. */
  const said = useCallback((error: FollowUpInputProblem): Problem => {
    if (error.field === "hours") return { where: "hours", text: t("errorHours") }
    if (error.field === "taskPeople") return { where: "people", text: t(error.problem === "empty" ? "errorTaskPeople" : "errorTaskPerson") }
    if (error.field !== "steps") return { where: "form", text: t("errorSave") }
    const at = { where: "steps" as const, step: error.step, language: error.language }
    switch (error.problem) {
      case "empty": return { where: "steps", text: t("errorNoSteps") }
      case "after":
      case "after_range": return { ...at, time: true, text: t("errorAfterRange") }
      case "after_order": return { ...at, time: true, text: t("errorAfterOrder") }
      case "text_empty": return { ...at, text: t("errorTextEmpty") }
      case "text_too_long": return { ...at, text: t("errorTextLong", { max: TEXT_MAX }) }
      case "text_agent_name":
      case "text_unknown_word": return { ...at, text: t("errorTextWord") }
      case "text_no_words": return { ...at, text: t("errorTextNoWords") }
      case "template_missing": return { ...at, late: true, text: t("errorTemplateMissing") }
      case "template_unknown": return { ...at, late: true, text: t("errorTemplateUnknown") }
      case "nothing": return { ...at, text: t("errorNothing") }
      default: return { where: "form", text: t("errorSave") }
    }
  }, [t])

  // A refusal about a step or the hours is said where it is — and that place is brought into view: the form is
  // long, and the button that was pressed stays at the bottom of the screen.
  const formRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!problem || problem.where === "form") return
    const place = formRef.current?.querySelector<HTMLElement>('[data-testid="field-problem"]')
    if (place && typeof place.scrollIntoView === "function") place.scrollIntoView({ block: "center", behavior: "smooth" })
  }, [problem])

  const refuse = (found: Problem) => {
    setProblem(found)
    const step = found.step !== undefined ? draft?.steps[found.step - 1] : undefined
    if (step && found.language) setShown((now) => ({ ...now, [step.key]: found.language as FollowUpLanguage }))
  }

  const save = async () => {
    if (!draft || !loaded || saving) return
    const body = bodyOf(draft)
    // The server's own check, before the request leaves: the same rules, the same words.
    const checked = mergeFollowUpInput(loaded.rule, body, new Date())
    if (!checked.ok) return refuse(said(checked.error))
    setSaving(true)
    setProblem(null)
    try {
      const res = await fetch(ENDPOINT, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => null) as ({ data?: Loaded } & Partial<FollowUpInputProblem>) | null
      if (res.ok && json?.data) {
        setLoaded(json.data)
        // The steps keep their keys, so the editors keep their carets and the open language stays.
        setJustSaved(true)
        return
      }
      if (res.status === 403) return refuse({ where: "form", text: t("errorForbidden") })
      if (json?.field && json.problem) return refuse(said(json as FollowUpInputProblem))
      refuse({ where: "form", text: t("errorSave") })
    } catch {
      refuse({ where: "form", text: t("errorSave") })
    } finally {
      setSaving(false)
    }
  }

  /** The templates again, without touching the form. `fromMeta` — the CRM first asks Meta what it has decided. */
  const refreshTemplates = async (fromMeta: boolean): Promise<boolean> => {
    if (!loaded) return false
    let worked = true
    if (fromMeta) {
      const asked = await Promise.all(loaded.numbers.map((number) =>
        fetch(`/api/v1/whatsapp/templates?channelConfigId=${encodeURIComponent(number.id)}`, { method: "POST" }).then((res) => res.ok, () => false)))
      worked = asked.every(Boolean)
    }
    const res = await fetch(ENDPOINT, { cache: "no-store" })
    if (!res.ok) return false
    const fresh = (await res.json()).data as Loaded
    setLoaded((now) => (now ? { ...now, numbers: fresh.numbers, templates: fresh.templates, pending: fresh.pending, otherTemplates: fresh.otherTemplates } : now))
    return worked
  }

  const exampleWords = useMemo(() => ({
    question: t("sampleQuestion"), answer: t("sampleAnswer"), reply: t("sampleReply"), decline: t("sampleDecline"), goodbye: t("sampleGoodbye"),
  }), [t])

  if (loadError || !loaded || !draft) {
    return loadError ? (
      <div className="rounded-xl border bg-card p-5" role="alert">
        <p className="text-sm">{loadError === "forbidden" ? t("errorLoadForbidden") : t("errorLoad")}</p>
        {loadError === "failed" && <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => void load()}>{t("retry")}</Button>}
      </div>
    ) : (
      <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {t("loading")}</p>
    )
  }

  const zone = loaded.timeZone ?? DEFAULT_ZONE
  const steps = stepsOf(draft)
  const windowed = draft.channels.filter(channelHasWindow)
  const names = (channels: readonly string[]) => channels.map((channel) => CHANNEL_NAME[channel as FollowUpChannel] ?? channel).join(", ")
  const summary = !draft.enabled
    ? t("summaryOff")
    : draft.steps.length === 0 ? t("summaryNoSteps")
      : draft.channels.length === 0 ? t("summaryNoChannel")
        : t("summaryOn", { n: draft.steps.length, channels: names(draft.channels), from: draft.from, to: draft.to })

  const addStep = () => {
    const last = draft.steps[draft.steps.length - 1]
    const next: Pick<DraftStep, "n" | "unit"> = !last
      ? { n: 3, unit: "h" }
      : last.unit === "h" ? { n: 1, unit: "d" } : { n: Math.min(AFTER_MAX_MINUTES / (24 * 60), last.n + 2), unit: "d" }
    change({ steps: [...draft.steps, { key: newKey(), ...next, text: { az: STARTER_TEXTS[draft.steps.length] ?? STARTER_TEXTS[0], ru: "", en: "" }, late: { template: null, task: false } }] })
  }

  const templateFor = (name: string, customerText: string) => pickTemplateLanguage(loaded.templates.filter((template) => template.name === name), customerText)
  const templateText = (name: string, customerText: string): string | null => {
    const template = templateFor(name, customerText)
    return template ? templateReminderText(template, t("sampleName")) : null
  }

  const previewChannel = exampleChannel && draft.channels.includes(exampleChannel) ? exampleChannel : draft.channels[0] ?? null
  const exampleSteps = steps.filter((step) => step.afterMinutes > 0)
  const events = previewChannel
    ? followUpExample({ steps: exampleSteps, channel: previewChannel, scenario, customerName: t("sampleName"), words: exampleWords, templateText })
    : []
  const taskSteps = steps.some((step) => step.late?.task)
  const afterLabel = (minutes: number) =>
    minutes % (24 * 60) === 0 ? t("afterDays", { n: minutes / (24 * 60) })
      : minutes % 60 === 0 ? t("afterHours", { n: minutes / 60 })
        : minutes > 24 * 60 ? t("afterDays", { n: Math.round(minutes / (24 * 60)) })
          : minutes > 90 ? t("afterHours", { n: Math.round(minutes / 60) }) : t("afterMinutes", { n: minutes })

  return (
    <div className="@container space-y-5" ref={formRef}>
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-4 sm:p-5">
        <div className="min-w-0 flex-1 basis-72">
          <h2 className="text-base font-semibold">{t("title")}</h2>
          <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">{t("lead")}</p>
          <p className="mt-2 text-sm font-medium" data-testid="follow-up-summary">{summary}</p>
        </div>
        <label className="flex shrink-0 items-center gap-2.5 text-sm font-medium">
          <Switch checked={draft.enabled} onCheckedChange={(enabled) => change({ enabled })} aria-label={t("title")} data-testid="follow-up-enabled" />
          <span>{draft.enabled ? t("on") : t("off")}</span>
        </label>
      </section>

      {results && (hasFollowUpResults(results) ? (
        <section className="rounded-xl border bg-card p-4 sm:p-5" data-testid="follow-up-results">
          <h2 className="text-sm font-semibold">{t("resultsTitle", { days: results.days })}</h2>
          <p className="mt-1 max-w-[80ch] text-xs text-muted-foreground">{t("resultsHint", { hours: results.answerHours })}</p>
          <dl className="mt-3 grid grid-cols-2 gap-3 @3xl:grid-cols-4">
            <Figure testId="reminded" label={t("resultsRemindedLabel")} value={results.reminded} sub={t("resultsRemindedSub", { c: results.reminded, n: results.messages })} />
            <Figure testId="answered" label={t("resultsAnsweredLabel")} value={results.answered} sub={t("resultsAnsweredSub", { n: results.reminded })} strong />
            <Figure testId="tasks" label={t("resultsTasksLabel")} value={results.tasks} sub={t("resultsTasksSub")} />
            <Figure
              testId="not-sent" label={t("resultsNotSentLabel")}
              value={notSentTotal(results)}
              sub={[
                ...(results.notSent.outsideWindow > 0 ? [t("resultsNotSentWindow", { n: results.notSent.outsideWindow })] : []),
                ...(results.notSent.late > 0 ? [t("resultsNotSentLate", { n: results.notSent.late })] : []),
                ...(results.notSent.noTemplate > 0 ? [t("resultsNotSentTemplate", { n: results.notSent.noTemplate })] : []),
                ...(results.notSent.limit > 0 ? [t("resultsNotSentLimit", { n: results.notSent.limit })] : []),
                ...(results.notSent.failed > 0 ? [t("resultsNotSentFailed", { n: results.notSent.failed })] : []),
              ]}
              none={t("resultsNotSentNone")}
            />
          </dl>
          {(results.waiting > 0 || results.stopped > 0 || results.notSent.outsideWindow > 0 || results.paid.messages > 0) && (
            <ul className="mt-3 space-y-1 text-xs text-muted-foreground" data-testid="follow-up-results-notes">
              {results.paid.messages > 0 && <li data-testid="follow-up-results-paid">{t("resultsPaid", { n: results.paid.messages, sum: usdText(results.paid.usd, locale) })}</li>}
              {results.waiting > 0 && <li>{t("resultsWaiting", { n: results.waiting, hours: results.answerHours })}</li>}
              {results.stopped > 0 && <li>{t("resultsStopped", { n: results.stopped })}</li>}
              {results.notSent.outsideWindow > 0 && <li>{t("resultsWindowAdvice")}</li>}
            </ul>
          )}
        </section>
      ) : loaded.rule.enabled ? (
        <p className="px-1 text-xs text-muted-foreground" data-testid="follow-up-results-empty">{t("resultsEmpty")}</p>
      ) : null)}

      {/* Two columns only where the page itself is wide enough — the menu beside it may be open or folded. */}
      <div className="grid grid-cols-1 items-start gap-5 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
        <div className="@container min-w-0 space-y-5">
          {/* Channels */}
          <section className="rounded-xl border bg-card p-4 sm:p-5">
            <h2 className="text-sm font-semibold">{t("channelsTitle")}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{t("channelsHint")}</p>
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t("channelsTitle")}>
              {FOLLOW_UP_CHANNELS.map((channel) => {
                const chosen = draft.channels.includes(channel)
                const connected = loaded.connected.includes(channel)
                return (
                  <Button
                    key={channel} type="button" variant={chosen ? "selected" : "outline"} aria-pressed={chosen}
                    disabled={!connected && !chosen} className="h-auto gap-2 rounded-xl px-3 py-2"
                    onClick={() => change({ channels: chosen ? draft.channels.filter((other) => other !== channel) : FOLLOW_UP_CHANNELS.filter((other) => other === channel || draft.channels.includes(other)) })}
                    data-testid={`follow-up-channel-${channel}`}
                  >
                    <ChannelLogo channel={channel} className="h-5 w-5" />
                    <span className="text-sm">{CHANNEL_NAME[channel]}</span>
                    {!connected && <span className="text-[11px] font-normal text-muted-foreground">· {t("channelNotConnected")}</span>}
                  </Button>
                )
              })}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">{t("channelOnlyNew")}</p>
            {windowed.length > 0 && (
              <p className="mt-2 flex items-start gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground" data-testid="follow-up-meta-note">
                <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>{t("metaNote")} {t("metaNoteLate")}</span>
              </p>
            )}
          </section>

          {/* Steps */}
          <section className="rounded-xl border bg-card p-4 sm:p-5">
            <h2 className="text-sm font-semibold">{t("stepsTitle")}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{t("stepsHint")}</p>
            <ol className="mt-1 divide-y">
              {draft.steps.map((step, index) => {
                const number = index + 1
                const language = shown[step.key] ?? "az"
                const mine = problem?.where === "steps" && problem.step === number ? problem : null
                const past = channelsPastWindow(minutesOf(step), draft.channels)
                const late = lateOf(step, draft.channels)
                // Nothing is switched on for these: the step does not go there.
                const lost = past.filter((channel) => !late?.task && !(channel === "whatsapp" && late?.template !== null && late?.template !== undefined))
                const taskChannels = past.filter((channel) => channel !== "whatsapp" || late?.template == null)
                const usesText = stepUsesText(minutesOf(step), draft.channels)
                const length = step.text[language].length
                return (
                  <li key={step.key} className="py-4" data-testid="follow-up-step">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm">
                      <span className="mr-1 font-semibold">{t("stepName", { n: number })}</span>
                      <span className="text-muted-foreground">{t("stepBefore")}</span>
                      <input
                        type="number" inputMode="numeric" min={1} max={step.unit === "d" ? 30 : 720} value={step.n === 0 ? "" : step.n}
                        // An emptied field stays empty while a person types the new number; saving it empty is refused at this step.
                        onChange={(event) => { const value = event.target.value === "" ? 0 : Math.round(Number(event.target.value)); if (Number.isFinite(value) && value >= 0) changeStep(step.key, { n: Math.min(value, step.unit === "d" ? 30 : 720) }) }}
                        aria-label={`${t("stepName", { n: number })}: ${t("stepAmount")}`} data-testid="follow-up-step-n"
                        className={cn("h-9 w-16 rounded-md border bg-background px-2 text-center font-semibold tabular-nums", mine?.time && "border-red-500")}
                      />
                      <select
                        value={step.unit} onChange={(event) => changeStep(step.key, { unit: event.target.value as Unit, n: event.target.value === "d" ? Math.min(step.n, 30) : step.n })}
                        aria-label={`${t("stepName", { n: number })}: ${t("stepUnit")}`} data-testid="follow-up-step-unit"
                        className="h-9 rounded-md border bg-background px-2 text-sm"
                      >
                        <option value="h">{t("unitHours", { n: step.n })}</option>
                        <option value="d">{t("unitDays", { n: step.n })}</option>
                      </select>
                      <Button type="button" variant="ghost" size="sm" className="ml-auto px-2 text-muted-foreground" onClick={() => change({ steps: draft.steps.filter((other) => other.key !== step.key) })} data-testid="follow-up-step-remove">
                        <Trash2 className="h-3.5 w-3.5" aria-hidden /> {t("removeStep")}
                      </Button>
                    </div>

                    {usesText && (<>
                    {past.length > 0 && <p className="mt-3 text-xs text-muted-foreground" data-testid="follow-up-step-text-for">{t("textFor", { channels: names(draft.channels.filter((channel) => !past.includes(channel))) })}</p>}
                    <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label={t("textLabel")}>
                      {FOLLOW_UP_LANGUAGES.map((code) => (
                        <Button
                          key={code} type="button" size="sm" aria-pressed={language === code}
                          variant={language === code ? "selected" : "outline"} className="px-3"
                          onClick={() => setShown((now) => ({ ...now, [step.key]: code }))} data-testid={`follow-up-step-lang-${code}`}
                        >
                          {t(code === "az" ? "langAz" : code === "ru" ? "langRu" : "langEn")}
                          {code === "az"
                            ? <span className="font-normal text-muted-foreground">· {t("langRequired")}</span>
                            : step.text[code].trim() ? <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden /> : null}
                        </Button>
                      ))}
                      <Button type="button" variant="outline" size="sm" className="ml-auto px-3" title={t("insertNameHint")} onClick={() => editors.current.get(`${step.key}:${language}`)?.insertVariable("contact.first_name")} data-testid="follow-up-step-name">
                        <UserRound className="h-3.5 w-3.5" aria-hidden /> {t("insertName")}
                      </Button>
                    </div>
                    <div className="mt-2">
                      <ReplyTextEditor
                        key={`${step.key}:${language}`}
                        ref={(handle) => { if (handle) editors.current.set(`${step.key}:${language}`, handle); else editors.current.delete(`${step.key}:${language}`) }}
                        value={step.text[language]} resetKey={`${step.key}:${language}`} locale={locale}
                        placeholder={t("textLabel")} ariaLabel={`${t("stepName", { n: number })}: ${t("textLabel")}`}
                        invalid={!!mine?.language && mine.language === language}
                        onChange={(text) => changeStep(step.key, { text: { ...step.text, [language]: text } })}
                        testId="follow-up-step-text" className="min-h-[84px]"
                      />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-start justify-between gap-x-4 gap-y-1 text-xs">
                      <p className="min-w-0 flex-1 basis-56 text-muted-foreground">{language === "az" ? t("insertNameHint") : t("langOptionalHint")}</p>
                      <p className={cn("shrink-0 tabular-nums", length > TEXT_MAX ? "text-red-600" : "text-muted-foreground")}>{t("chars", { n: length, max: TEXT_MAX })}</p>
                    </div>
                    </>)}
                    {mine && !mine.late && <p className="mt-2 text-xs text-red-600" role="alert" data-testid="field-problem">{mine.text}</p>}
                    {past.length > 0 && isPastWindow(minutesOf(step)) && (
                      <LateStep
                        late={{ template: past.includes("whatsapp") ? step.late.template : null, task: step.late.task }}
                        past={past} pastNames={names(past)} lost={names(lost)} everywhereLost={lost.length === draft.channels.length}
                        taskChannels={names(taskChannels)} choice={loaded}
                        customerName={t("sampleName")} customerText={t("sampleQuestion")} locale={locale}
                        stepLabel={t("stepName", { n: number })} problem={mine?.late ? mine.text : null}
                        onChange={(next) => changeStep(step.key, { late: next })} onRefresh={refreshTemplates}
                      />
                    )}
                  </li>
                )
              })}
            </ol>
            {problem?.where === "steps" && problem.step === undefined && <p className="mb-3 text-xs text-red-600" role="alert" data-testid="field-problem">{problem.text}</p>}
            {draft.steps.length < STEPS_MAX ? (
              <Button type="button" variant="outline" size="sm" onClick={addStep} data-testid="follow-up-step-add">
                <Plus className="h-3.5 w-3.5" aria-hidden /> {t("addStep")}
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">{t("maxSteps")}</p>
            )}
          </section>

          {/* Who writes by hand where the CRM cannot */}
          {taskSteps && (
            <section className="rounded-xl border bg-card p-4 sm:p-5" data-testid="follow-up-task-people">
              <h2 className="text-sm font-semibold">{t("taskPeopleTitle")}</h2>
              <p className="mt-1 text-xs text-muted-foreground">{t("taskPeopleHint")}</p>
              <div className="mt-3 grid grid-cols-1 gap-2 @lg:grid-cols-2" role="group" aria-label={t("taskPeopleTitle")}>
                {loaded.people.map((person) => {
                  const chosen = draft.taskPeople.includes(person.id)
                  return (
                    <Button
                      key={person.id} type="button" variant={chosen ? "selected" : "outline"} aria-pressed={chosen}
                      className="h-auto min-w-0 justify-between gap-3 rounded-xl px-3 py-2.5 text-left"
                      onClick={() => change({ taskPeople: chosen ? draft.taskPeople.filter((id) => id !== person.id) : [...draft.taskPeople, person.id] })}
                      data-testid="follow-up-task-person"
                    >
                      <span className="min-w-0 truncate text-sm font-medium">{person.name || "—"}</span>
                      {chosen && <Check className="h-4 w-4 shrink-0" aria-hidden />}
                    </Button>
                  )
                })}
              </div>
              {problem?.where === "people" && <p className="mt-2 text-xs text-red-600" role="alert" data-testid="field-problem">{problem.text}</p>}
            </section>
          )}

          {/* What stops it */}
          <section className="rounded-xl border bg-card p-4 sm:p-5">
            <h2 className="text-sm font-semibold">{t("stopsTitle")}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{t("stopsHint")}</p>
            <ul className="mt-2 divide-y">
              {(["Reply", "Words", "Switch"] as const).map((name) => (
                <li key={name} className="flex items-start justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{t(`stop${name}`)}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{t(`stop${name}Hint`)}</p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border bg-muted/60 px-2.5 py-1 text-[11px] text-muted-foreground">
                    <Lock className="h-3 w-3" aria-hidden /> {t("always")}
                  </span>
                </li>
              ))}
              {([["otherChannel", "Other"], ["staff", "Staff"], ["deal", "Deal"]] as const).map(([key, name]) => (
                <li key={key} className="flex items-start justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{t(`stop${name}`)}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{t(`stop${name}Hint`)}</p>
                  </div>
                  <Switch checked={draft.stops[key]} onCheckedChange={(on) => change({ stops: { ...draft.stops, [key]: on } })} aria-label={t(`stop${name}`)} data-testid={`follow-up-stop-${key}`} />
                </li>
              ))}
            </ul>
          </section>

          {/* Sending hours */}
          <section className="rounded-xl border bg-card p-4 sm:p-5">
            <h2 className="text-sm font-semibold">{t("hoursTitle")}</h2>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
              <span className="text-muted-foreground">{t("hoursLabel")}</span>
              {/* «09:00 – 21:00» stays one piece: a dash left alone at the end of a line reads as nothing. */}
              <span className="inline-flex items-center gap-2 whitespace-nowrap">
              <select value={draft.from} onChange={(event) => change({ from: event.target.value })} aria-label={t("hoursFrom")} data-testid="follow-up-hours-from"
                className={cn("h-9 rounded-md border bg-background px-2 text-sm tabular-nums", problem?.where === "hours" && "border-red-500")}>
                {(HOURS_FROM.includes(draft.from) ? HOURS_FROM : [draft.from, ...HOURS_FROM]).map((time) => <option key={time} value={time}>{time}</option>)}
              </select>
              <span aria-hidden>–</span>
              <select value={draft.to} onChange={(event) => change({ to: event.target.value })} aria-label={t("hoursTo")} data-testid="follow-up-hours-to"
                className={cn("h-9 rounded-md border bg-background px-2 text-sm tabular-nums", problem?.where === "hours" && "border-red-500")}>
                {(HOURS_TO.includes(draft.to) ? HOURS_TO : [draft.to, ...HOURS_TO]).map((time) => <option key={time} value={time}>{time}</option>)}
              </select>
              </span>
            </div>
            {problem?.where === "hours" && <p className="mt-2 text-xs text-red-600" role="alert" data-testid="field-problem">{problem.text}</p>}
            <p className="mt-2 text-xs text-muted-foreground">{t("hoursHint")}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t("hoursZone", { zone })}</p>
          </section>
        </div>

        {/* The made-up conversation */}
        <aside className="min-w-0 rounded-xl border bg-card p-4 @4xl:sticky @4xl:top-4 sm:p-5" aria-label={t("previewTitle")} data-testid="follow-up-example">
          <h2 className="text-sm font-semibold">{t("previewTitle")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{t("previewHint")}</p>
          {draft.channels.length > 1 && (
            <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label={t("previewChannel")}>
              {draft.channels.map((channel) => (
                <Button key={channel} type="button" size="sm" variant={previewChannel === channel ? "selected" : "outline"} aria-pressed={previewChannel === channel} className="gap-1.5 px-2.5" onClick={() => setExampleChannel(channel)} data-testid={`follow-up-example-channel-${channel}`}>
                  <ChannelLogo channel={channel} className="h-4 w-4" /> {CHANNEL_NAME[channel]}
                </Button>
              ))}
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label={t("previewScenario")}>
            {EXAMPLE_SCENARIOS.map((name) => (
              <Button key={name} type="button" size="sm" variant={scenario === name ? "selected" : "outline"} aria-pressed={scenario === name} className="h-auto min-h-8 whitespace-normal px-2.5 py-1 text-left" onClick={() => setScenario(name)} data-testid={`follow-up-scenario-${name}`}>
                {t(`scenario_${name}`)}
              </Button>
            ))}
          </div>

          {!previewChannel ? (
            <p className="mt-4 rounded-lg bg-muted/60 px-3 py-6 text-center text-xs text-muted-foreground" data-testid="follow-up-example-empty">{t("previewNoChannel")}</p>
          ) : (
            <div className="mt-4 overflow-hidden rounded-xl border">
              <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-2">
                <ChannelLogo channel={previewChannel} className="h-5 w-5" />
                <span className="min-w-0 truncate text-sm font-medium">{t("sampleName")}</span>
                <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{CHANNEL_NAME[previewChannel]}</span>
              </div>
              <ol className="flex flex-col gap-2 bg-muted/20 px-3 py-3 text-sm" data-testid="follow-up-example-thread">
                {events.map((event, index) => {
                  if (event.kind === "customer") {
                    // The customer's reply is timed from the reminder it answers, not from our answer hours ago.
                    const before = events[index - 1]
                    const since = before && before.kind === "reminder" ? event.afterMinutes - before.afterMinutes : event.afterMinutes
                    return (
                      <li key={index} className="flex flex-col items-start gap-1" data-event="customer">
                        {event.afterMinutes > 0 && <Gap>{afterLabel(since)}</Gap>}
                        <p className="max-w-[85%] rounded-2xl rounded-bl-md border bg-background px-3 py-2 [overflow-wrap:anywhere]">{event.text}</p>
                      </li>
                    )
                  }
                  if (event.kind === "answer") {
                    return (
                      <li key={index} className="flex flex-col items-end gap-0.5" data-event="answer">
                        <p className="max-w-[85%] rounded-2xl rounded-br-md bg-zinc-900 px-3 py-2 text-zinc-50 dark:bg-zinc-700 [overflow-wrap:anywhere]">{event.text}</p>
                        <span className="text-[11px] text-muted-foreground">{t("ourAnswer")}</span>
                      </li>
                    )
                  }
                  if (event.kind === "reminder") {
                    return (
                      <li key={index} className="flex flex-col items-end gap-0.5" data-event="reminder">
                        <Gap>{afterLabel(event.afterMinutes)}</Gap>
                        <p className="max-w-[85%] rounded-2xl rounded-br-md bg-primary px-3 py-2 text-primary-foreground [overflow-wrap:anywhere]">{event.text}</p>
                        <span className="text-[11px] text-muted-foreground" data-testid={event.paid ? "follow-up-example-paid" : undefined}>
                          {t("reminderMark")} · {t("stepName", { n: event.step })}
                          {event.paid && ` · ${t("paidMark", { price: usdText(templatePriceUsd(templateFor(exampleSteps[event.step - 1]?.late?.template ?? "", exampleWords.question)?.category), locale) })}`}
                        </span>
                      </li>
                    )
                  }
                  if (event.kind === "not_sent") {
                    return (
                      <li key={index} className="flex flex-col gap-1" data-event="not_sent">
                        <Gap>{afterLabel(event.afterMinutes)}</Gap>
                        <Line tone="warn">
                          {t(event.reason === "no_template" ? "notSentTemplate" : event.reason === "template_limit" ? "notSentLimit" : event.goesOn ? "notSentWindowGoesOn" : "notSentWindow", { step: event.step })}
                        </Line>
                      </li>
                    )
                  }
                  if (event.kind === "task") {
                    return (
                      <li key={index} className="flex flex-col gap-1" data-event="task">
                        <Gap>{afterLabel(event.afterMinutes)}</Gap>
                        <Line tone="plain">
                          {event.because === "window" ? t("taskWindow", { channel: CHANNEL_NAME[previewChannel] }) : t("taskInstead")}{" "}
                          <b className="font-semibold text-foreground">{silentCustomerTaskNotice({ customer: t("sampleName"), channel: previewChannel, minutes: event.afterMinutes, because: event.because })(locale).title}</b>
                        </Line>
                      </li>
                    )
                  }
                  return <li key={index} data-event="end"><Line tone="plain">{t(`end_${event.reason}`)}</Line></li>
                })}
              </ol>
            </div>
          )}
          {!draft.enabled && previewChannel && <p className="mt-3 text-xs text-muted-foreground" data-testid="follow-up-example-off">{t("previewOff")}</p>}
        </aside>
      </div>

      {/* Stays at the bottom of the working area while the form scrolls; never over the menu. The negative offsets are
          the layout's own padding: without them the form shows through in the strip under the bar. */}
      <div className="sticky -bottom-3 z-10 -mx-4 border-t bg-background/95 backdrop-blur sm:-bottom-4 sm:-mx-6 lg:-bottom-8">
        <div className="flex flex-wrap items-center justify-end gap-3 px-4 py-3 sm:px-6">
          <p className={cn("min-w-0 flex-1 text-xs", problem ? "text-red-600" : "text-muted-foreground")} role="status" data-testid="follow-up-state">
            {problem ? (problem.where === "form" ? problem.text : t("fixAbove")) : saving ? t("saving") : dirty ? t("unsaved") : justSaved ? t("saved") : t("noChanges")}
          </p>
          <Button type="button" onClick={() => void save()} disabled={saving || !dirty} data-testid="follow-up-save">
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} {t("save")}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** One number of the result. Several lines under it are several reasons, each on its own line. */
function Figure({ label, value, sub, none, strong, testId }: { label: string; value: number; sub: string | string[]; none?: string; strong?: boolean; testId: string }) {
  const lines = typeof sub === "string" ? [sub] : sub.length > 0 ? sub : none ? [none] : []
  return (
    <div className="min-w-0 rounded-lg bg-muted/50 px-3 py-2.5" data-testid={`follow-up-result-${testId}`}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("mt-0.5 text-xl font-semibold tabular-nums", strong && value > 0 && "text-primary")}>{value}</dd>
      {lines.map((line) => <dd key={line} className="text-[11px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{line}</dd>)}
    </div>
  )
}

/** How long after our answer: a quiet line between two moments of the conversation. */
function Gap({ children }: { children: React.ReactNode }) {
  return <span className="self-center rounded-full bg-background px-2.5 py-0.5 text-[11px] text-muted-foreground shadow-sm">{children}</span>
}

/** What happened instead of a message: said in the thread, where the message would have been. */
function Line({ tone, children }: { tone: "plain" | "warn"; children: React.ReactNode }) {
  return (
    <p className={cn(
      "rounded-lg px-3 py-2 text-xs leading-relaxed",
      tone === "warn" ? "bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" : "bg-background text-muted-foreground",
    )}>
      {children}
    </p>
  )
}
