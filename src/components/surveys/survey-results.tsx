"use client"

/**
 * The answers of a survey as a place to work (owner 2026-12-24, on the old one: «не интуитивные… без виджетов, без
 * подсказок»; mock-up docs/mockups/contact-lead-cards): first those who are unhappy and wait for a call, then figures that
 * are pressed to choose answers, then each answer with what can be done about it. Of the same parts as a person's card.
 */
import { useCallback, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, Download, Lightbulb, Loader2, Phone, Send, ThumbsUp, User, X } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { Hint } from "@/components/hint"
import { BrowserCallAction } from "@/components/leads/lead-browser-call-action"
import { ClickToCallButton } from "@/components/call-widget"
import { usePersonCard } from "@/components/person-card/contact-card"
import { Ask, Bar, CardRequestError, FOOT_BUTTON, Pill, sendJson, useMoments, Widget } from "@/components/person-card/kit"
import { CallPanel, MainStep, type OutcomeCode, type StepView } from "@/components/person-card/main-step"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import type { SurveyAnswer, SurveyResults as Results } from "@/lib/surveys/results"
import type { AnswerMood } from "@/lib/surveys/topics"
import { cn } from "@/lib/utils"
import { SurveySendDialog } from "./send-dialog"

const SHOWN = 12
const OUTCOMES: readonly OutcomeCode[] = ["sorry", "willFix", "unhappy", "refund"]
const FILL: Record<AnswerMood, string> = { bad: "bg-red-500 dark:bg-red-400", mid: "bg-amber-400", good: "bg-emerald-600 dark:bg-emerald-400" }
const SCORE: Record<AnswerMood | "none", string> = {
  bad: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300", mid: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200",
  good: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300", none: "bg-muted text-muted-foreground",
}
const STATUS: Record<string, string> = { draft: "statusDraft", active: "statusActive", paused: "statusPaused", archived: "statusClosed" }

export function SurveyResults({ surveyId, userId, mayConnectMail, onTour, back, settings }: {
  surveyId: string
  userId?: string | null
  mayConnectMail: boolean
  onTour: () => void
  back: ReactNode
  /** What stands under the answers: when it is sent by itself, the questions, statistics. */
  settings: (results: Results, reload: () => Promise<void>) => ReactNode
}) {
  const t = useTranslations("surveyResults")
  const tp = useTranslations("personCard")
  const ts = useTranslations("surveys")
  const { has } = useOrgModules()
  const { card: data, failed, reload } = usePersonCard<Results>(`/api/v1/surveys/${surveyId}/results`)
  const [pick, setPick] = useState<{ score: number } | { word: string } | null>(null)
  const [limit, setLimit] = useState(SHOWN)
  // Whom one is calling, and where the call was begun: the panel opens in that very place.
  const [call, setCall] = useState<{ id: string; at: "step" | "answer" } | null>(null)
  const [sending, setSending] = useState(false)

  const choose = useCallback((next: { score: number } | { word: string }) => {
    setLimit(SHOWN)
    setPick((now) => (now && JSON.stringify(now) === JSON.stringify(next) ? null : next))
  }, [])
  const topic = pick && "word" in pick ? data?.topics.find((one) => one.word === pick.word) ?? null : null
  const chosen = useMemo(() => {
    if (!data) return []
    if (!pick) return data.answers
    return "score" in pick ? data.answers.filter((one) => one.score === pick.score) : data.answers.filter((one) => topic?.answers.includes(one.id))
  }, [data, pick, topic])

  if (failed && !data) {
    return (
      <div className="flex flex-col gap-3">
        {back}
        <section role="alert" data-testid="survey-failed" className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-4"><span className="min-w-0 flex-1 text-[15px]">{ts("notFound")}</span><Button variant="outline" onClick={() => void reload()}>{tp("feed.retry")}</Button></section>
      </div>
    )
  }
  if (!data) return <div className="flex flex-col gap-3">{back}<div role="status" className="grid gap-4"><span className="h-28 animate-pulse rounded-2xl bg-muted" /><span className="h-64 animate-pulse rounded-2xl bg-muted" /></div></div>

  const { survey, can } = data
  const waiting = data.answers.filter((one) => one.call?.state === "waiting")
  const first = waiting[0]
  const open = survey.status === "active"
  const steps: StepView[] = data.total === 0
    ? (can.edit && open && data.sent.invited === 0 ? [{ id: "send", title: t("step.emptyTitle"), why: t("step.emptyWhy"), go: t("send"), short: t("send"), icon: <Send aria-hidden />, run: () => setSending(true) }] : [])
    : first ? [{ id: "call", title: t("step.title", { n: waiting.length }), quote: first.comment, why: t("step.why", { name: first.person.name ?? t("answer.nobody"), score: first.score ?? 0 }), go: t("step.go"), short: t("answer.call"), icon: <Phone aria-hidden />, run: () => setCall({ id: first.id, at: "step" }) }] : []
  const done = data.total === 0
    ? { title: t("step.emptyTitle"), why: data.sent.invited > 0 ? t("step.emptyWait", { n: data.sent.invited }) : t("step.emptyWhy") }
    : { title: t("step.doneTitle"), why: t("step.doneWhy") }

  const panel = (answer: SurveyAnswer) => answer.person.id && (
    <CallPanel
      key={answer.id} target={{ kind: "contact", id: answer.person.id, name: answer.person.name ?? "" }} phones={[...new Set(answer.person.phones)]} outcomes={OUTCOMES} userId={userId} mayTask={can.tasks}
      ways={has("voip") && answer.person.phone ? <><BrowserCallAction contactId={answer.person.id} phone={answer.person.phone} /><ClickToCallButton phone={answer.person.phone} contactId={answer.person.id} contactName={answer.person.name ?? ""} showLabel label={tp("call.byStation")} onError={(said) => toast.error(said)} className="h-11 gap-2 border bg-card px-4" /></> : undefined}
      onClose={() => setCall(null)} onSaved={() => { setCall(null); void reload() }}
    />
  )
  const called = call ? data.answers.find((one) => one.id === call.id) ?? null : null

  return (
    <div className="flex flex-col gap-3">
      {back}
      <div className="flex flex-col gap-4 @container" data-testid="survey-results">
        <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 rounded-2xl border bg-card p-4 sm:p-5">
          <div className="min-w-0 flex-[1_1_320px]">
            <h1 className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-2xl font-bold leading-tight tracking-tight"><span className="min-w-0 [overflow-wrap:anywhere]">{survey.name}</span><Pill tone={open ? "good" : "plain"}>{STATUS[survey.status] ? ts(STATUS[survey.status] as "statusActive") : survey.status}</Pill></h1>
            {survey.question && <p className="mt-1.5 text-[15px] leading-relaxed text-muted-foreground">«{survey.question}»</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Hint text={tp("head.howHint")}><Button variant="outline" size="sm" className={FOOT_BUTTON} data-testid="card-how" onClick={onTour}><Lightbulb className="h-4 w-4" />{tp("head.how")}</Button></Hint>
            <HelpButton slug="survey-detail" variant="label" />
            {data.total > 0 && <Hint text={t("downloadHint")}><Button asChild variant="outline" size="sm" className={FOOT_BUTTON}><a href={`/api/v1/surveys/${survey.id}/export`} download data-testid="survey-download"><Download className="h-4 w-4" />{t("download")}</a></Button></Hint>}
          </div>
        </header>

        <div className="grid gap-4 @[900px]:grid-cols-[minmax(0,1fr)_400px]">
          <div data-tour-id="survey-step" className="grid min-w-0">{called && call?.at === "step" ? panel(called) : <MainStep steps={steps} done={done.why} doneTitle={done.title} />}</div>
          <div data-tour-id="survey-mood" className="grid min-w-0"><MoodBox data={data} /></div>
        </div>

        <div data-tour-id="survey-scores" className={cn("grid items-stretch gap-4", data.total > 0 && "@[720px]:grid-cols-2 @[1160px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)] [&>#card-scores]:col-span-full @[1160px]:[&>#card-scores]:col-span-1")}>
          {data.total > 0 && <Widget id="scores" icon="reports" title={t("scores.title")} hint={t("scores.hint")}>
            <Columns data={data} chosen={pick && "score" in pick ? pick.score : null} onPick={(score) => choose({ score })} />
          </Widget>}
          {data.total > 0 && <Widget id="topics" icon="omni" title={t("topics.title")} hint={t("topics.hint")}>
            {data.topics.length === 0 ? <p className="text-[15px] text-muted-foreground">{t("topics.empty")}</p> : (
              <div className="flex flex-col gap-0.5">
                {data.topics.map((one) => {
                  const most = data.topics[0].total
                  const on = topic?.word === one.word
                  return (
                    <button
                      key={one.word} type="button" data-crm-color-role="toggle" aria-pressed={on} aria-label={t("topics.row", { word: one.word, good: one.good, bad: one.bad })} data-testid={`survey-topic-${one.word}`} onClick={() => choose({ word: one.word })}
                      className={cn("-mx-2 grid min-h-9 grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_28px] items-center gap-3 rounded-lg px-2 text-left text-[15px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "bg-muted font-semibold" : "hover:bg-muted/60")}
                    >
                      <span className="truncate" title={one.word}>{one.word}</span>
                      <span aria-hidden className="flex h-3 gap-0.5">{([["good", one.good], ["mid", one.total - one.good - one.bad], ["bad", one.bad]] as const).map(([mood, n]) => n > 0 && <i key={mood} className={cn("rounded-sm", FILL[mood])} style={{ width: `${(n / most) * 100}%` }} />)}</span>
                      <span className="text-right font-semibold tabular-nums">{one.total}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </Widget>}
          <SentWidget data={data} onSend={can.edit && open && steps[0]?.id !== "send" ? () => setSending(true) : undefined} onReminded={() => void reload()} />
        </div>

        {data.total > 0 && (
          <section data-tour-id="survey-answers" data-testid="survey-answers" className="flex flex-col gap-3">
            <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-2 pt-1">
              <h2 className="text-lg font-bold" aria-live="polite">{!pick ? t("list.title") : "score" in pick ? t("list.score", { score: pick.score, n: chosen.length }) : t("list.topic", { word: pick.word, n: chosen.length })}</h2>
              {pick && <Button variant="outline" size="sm" data-testid="survey-all" className={FOOT_BUTTON} onClick={() => { setPick(null); setLimit(SHOWN) }}><X aria-hidden className="h-4 w-4" />{t("list.all")}</Button>}
            </div>
            {chosen.length === 0 && <p className="text-[15px] text-muted-foreground">{t("list.none")}</p>}
            <div className="grid gap-4 [grid-auto-flow:dense] @[720px]:grid-cols-2 @[1160px]:grid-cols-3">
              {chosen.slice(0, limit).map((answer) => call?.at === "answer" && call.id === answer.id
                ? <div key={answer.id} className="col-span-full grid">{panel(answer)}</div>
                : <AnswerCard key={answer.id} answer={answer} max={survey.max} mayCall={can.call} onCall={() => setCall({ id: answer.id, at: "answer" })} />)}
            </div>
            {chosen.length > limit && <div><Button variant="outline" data-testid="survey-more" onClick={() => setLimit((now) => now + SHOWN)}>{t("list.more", { n: chosen.length - limit })}</Button></div>}
            {data.total > data.answers.length && <p className="text-sm text-muted-foreground">{t("list.last", { n: data.answers.length })}</p>}
          </section>
        )}

        {settings(data, reload)}
      </div>
      {sending && <SurveySendDialog surveyId={survey.id} surveyName={survey.name} open onOpenChange={(shown) => { if (!shown) setSending(false) }} canConnectMail={mayConnectMail} onSent={() => void reload()} />}
    </div>
  )
}

/** Every score in one number: a half-circle with its good and bad parts, and a hand that points at now. */
function MoodBox({ data }: { data: Results }) {
  const t = useTranslations("surveyResults")
  const { locale } = useMoments()
  const { figure, moods, survey } = data
  const nps = survey.type === "nps"
  const number = (value: number) => value.toLocaleString(locale === "en" ? "en-US" : "ru-RU", { maximumFractionDigits: 1 })
  const signed = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${number(Math.abs(value))}`
  const share = !figure ? null : nps ? (figure.value + 100) / 200 : (figure.value - survey.min) / (survey.max - survey.min)
  const point = (at: number, radius: number) => { const angle = Math.PI * (1 - at); return `${(100 + radius * Math.cos(angle)).toFixed(1)} ${(100 - radius * Math.sin(angle)).toFixed(1)}` }
  const zones: Array<[number, number, string]> = nps ? [[0, 0.49, "stroke-red-500 dark:stroke-red-400"], [0.51, 0.74, "stroke-amber-400"], [0.76, 1, "stroke-emerald-600 dark:stroke-emerald-400"]] : [[0, 0.39, "stroke-red-500 dark:stroke-red-400"], [0.41, 0.74, "stroke-amber-400"], [0.76, 1, "stroke-emerald-600 dark:stroke-emerald-400"]]
  return (
    <section data-testid="survey-mood" className="flex flex-col gap-2 rounded-2xl border bg-card p-4">
      <header className="flex items-center gap-1">
        <h2 className="text-[15px] font-semibold leading-tight">{t("figure.title")}</h2>
        <Ask text={nps ? t("figure.npsHint") : t("figure.averageHint")} />
        {figure?.change != null && figure.change !== 0 && <span className="ml-auto"><Pill tone={figure.change > 0 ? "good" : "bad"}>{t("figure.change", { n: signed(figure.change) })}</Pill></span>}
      </header>
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <svg viewBox="0 0 200 112" aria-hidden className="w-full max-w-[220px]">
          {zones.map(([from, to, color]) => <path key={from} d={`M${point(from, 84)} A84 84 0 0 1 ${point(to, 84)}`} fill="none" strokeWidth={17} className={cn(color, share === null && "opacity-30")} />)}
          {share !== null && <path d={`M100 100 L${point(Math.min(1, Math.max(0, share)), 62)}`} strokeWidth={5} strokeLinecap="round" className="stroke-foreground" />}
          <circle cx={100} cy={100} r={8} className="fill-foreground" />
        </svg>
        <p className="mt-1 text-3xl font-bold leading-none tabular-nums">{figure ? (nps ? signed(figure.value) : number(figure.value)) : "–"}{figure && !nps && <span className="ml-1.5 text-base font-medium text-muted-foreground">{t("figure.of", { max: survey.max })}</span>}</p>
        <p className="mt-1.5 text-sm text-muted-foreground">{t("figure.split", moods)}</p>
      </div>
    </section>
  )
}

const COLUMN = 112

function Columns({ data, chosen, onPick }: { data: Results; chosen: number | null; onPick: (score: number) => void }) {
  const t = useTranslations("surveyResults")
  const most = Math.max(1, ...data.scores.map((one) => one.count))
  return (
    <div className="mt-auto flex items-end gap-1.5 sm:gap-2">
      {data.scores.map(({ score, count, mood }) => (
        <Hint key={score} text={t("scores.bar", { score, n: count })}>
          <button
            type="button" data-crm-color-role="toggle" data-testid={`survey-score-${score}`} aria-pressed={chosen === score} aria-label={t("scores.bar", { score, n: count })} disabled={count === 0} onClick={() => onPick(score)}
            className={cn("flex min-w-0 flex-1 flex-col items-center gap-1 rounded-lg pb-1 text-sm font-semibold tabular-nums transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", count > 0 && "hover:bg-muted/60", chosen !== null && chosen !== score && "opacity-35")}
          >
            <span className="flex flex-col items-center justify-end gap-1 self-stretch" style={{ height: COLUMN + 24 }}>
              {count > 0 && count}
              <i aria-hidden className={cn("w-full max-w-12 rounded-md", count > 0 ? FILL[mood] : "bg-muted")} style={{ height: count > 0 ? Math.max(8, (count / most) * COLUMN) : 4 }} />
            </span>
            <span className={cn("text-[13px]", count === 0 && "font-normal text-muted-foreground")}>{score}</span>
          </button>
        </Hint>
      ))}
    </div>
  )
}

function SentWidget({ data, onSend, onReminded }: { data: Results; onSend?: () => void; onReminded: () => void }) {
  const t = useTranslations("surveyResults")
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const { sent, survey } = data
  const share = sent.invited > 0 ? Math.min(100, Math.round((sent.answered / sent.invited) * 100)) : null
  const remind = async () => {
    setBusy(true)
    const all = { sent: 0, failed: 0 }
    try {
      // A press goes in parts; a part that wrote to nobody ends it, so an address that always fails cannot turn it into a loop.
      for (;;) {
        const part = (await sendJson(`/api/v1/surveys/${survey.id}/remind`, "POST", {})).data as { sent: number; failed: number; refused: number; remaining: number }
        all.sent += part.sent; all.failed += part.failed
        if (part.remaining === 0 || part.sent + part.failed + part.refused === 0) break
      }
      toast.success(all.failed > 0 ? t("sent.some", { n: all.sent, failed: all.failed }) : t("sent.done", { n: all.sent }))
    } catch (error) {
      const code = error instanceof CardRequestError ? error.body.code : null
      toast.error(code === "MAIL_NOT_CONNECTED" ? t("sent.noMail") : code === "SURVEY_NOT_ACTIVE" ? t("sent.closed") : t("sent.some", { n: all.sent, failed: Math.max(1, sent.remind - all.sent) }))
    } finally { setBusy(false); setAsked(false); onReminded() }
  }
  return (
    <Widget
      id="sent" icon="marketing" title={t("sent.title")} hint={t("sent.hint")} pill={share !== null ? <Pill>{share}%</Pill> : undefined}
      foot={asked ? (
        <div className="flex w-full flex-col gap-2" role="group" data-testid="survey-remind-ask">
          <p className="text-sm leading-snug">{t("sent.ask", { n: sent.remind })}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={busy} data-testid="survey-remind-yes" className={cn(FOOT_BUTTON, "font-semibold")} onClick={() => void remind()}>{busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Send aria-hidden className="h-4 w-4" />}{t("sent.yes")}</Button>
            <Button variant="ghost" size="sm" disabled={busy} className={FOOT_BUTTON} onClick={() => setAsked(false)}>{t("sent.no")}</Button>
          </div>
        </div>
      ) : (sent.remind > 0 || onSend) ? (
        <>
          {sent.remind > 0 && <Button variant="outline" size="sm" data-testid="survey-remind" className={FOOT_BUTTON} onClick={() => setAsked(true)}>{t("sent.remind", { n: sent.remind })}</Button>}
          {onSend && <Button variant="outline" size="sm" data-testid="survey-send" className={FOOT_BUTTON} onClick={onSend}><Send aria-hidden className="h-4 w-4" />{t("send")}</Button>}
        </>
      ) : undefined}
    >
      <dl className="flex flex-col gap-3">
        {([["invited", sent.invited, 100, "bg-stone-300 dark:bg-stone-600"], ["answered", sent.answered, share ?? 0, "bg-orange-500"], ...(sent.byLink > 0 ? [["byLink", sent.byLink, null, ""] as const] : [])] as ReadonlyArray<readonly ["invited" | "answered" | "byLink", number, number | null, string]>).map(([key, n, percent, color]) => (
          <div key={key} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1.5">
            <dt className="text-[15px]">{t(`sent.${key}`)}</dt><dd className="font-bold tabular-nums">{n}</dd>
            {percent !== null && sent.invited > 0 && <span className="col-span-2"><Bar percent={percent} className={color} /></span>}
          </div>
        ))}
      </dl>
    </Widget>
  )
}

function AnswerCard({ answer, max, mayCall, onCall }: { answer: SurveyAnswer; max: number; mayCall: boolean; onCall: () => void }) {
  const t = useTranslations("surveyResults")
  const ts = useTranslations("surveys")
  const { moment } = useMoments()
  const { person, call, mood } = answer
  const channel = answer.channel ? CHANNEL[answer.channel] : null
  const under = [moment(answer.at), channel ? ts(channel) : answer.channel].filter(Boolean).join(" · ")
  const thanks = mood === "good" && person.phone ? `https://wa.me/${person.phone.replace(/\D/g, "")}?text=${encodeURIComponent(t("answer.thankText"))}` : null
  return (
    <article data-testid={`survey-answer-${answer.id}`} data-call={call?.state} className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4">
      <header className="flex items-center gap-3">
        <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-xl text-lg font-bold tabular-nums", SCORE[mood ?? "none"])} aria-label={answer.score === null ? t("answer.noScore") : ts("scoreOf", { score: answer.score, max })}>{answer.score ?? "–"}</span>
        <span className="min-w-0 flex-1"><b className="block text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{person.name ?? t("answer.nobody")}</b><span className="block text-[13px] text-muted-foreground">{under}</span></span>
        {call?.state === "waiting" && <Pill tone="bad">{t("answer.waiting")}</Pill>}
        {call?.state === "done" && <Hint text={call.by ? t("answer.talkedHint", { when: moment(call.at), by: call.by }) : moment(call.at)}><span tabIndex={0}><Pill tone="good"><Check aria-hidden className="mr-1 inline h-3.5 w-3.5" />{t("answer.talked")}</Pill></span></Hint>}
      </header>
      {answer.comment && <p className="whitespace-pre-line text-[15px] leading-relaxed [overflow-wrap:anywhere]">«{answer.comment}»</p>}
      {answer.answers.length > 0 && (
        <details className="text-sm">
          <summary className="w-fit cursor-pointer rounded font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("answer.others", { n: answer.answers.length })}</summary>
          <dl className="mt-2 flex flex-col gap-2">{answer.answers.map((one, index) => <div key={index}><dt className="text-muted-foreground">{one.question ?? t("answer.removed")}</dt><dd className="font-medium [overflow-wrap:anywhere]">{one.value === "yes" || one.value === "true" ? ts("questions.yes") : one.value === "no" || one.value === "false" ? ts("questions.no") : one.value}</dd></div>)}</dl>
        </details>
      )}
      {(person.id || answer.ticket) && (
        <footer className="mt-auto flex flex-wrap items-center gap-2 pt-1">
          {call?.state === "waiting" && mayCall && <Button variant="outline" size="sm" data-testid={`survey-call-${answer.id}`} className={cn(FOOT_BUTTON, "font-semibold")} onClick={onCall}><Phone aria-hidden className="h-4 w-4" />{t("answer.call")}</Button>}
          {thanks && <Hint text={t("answer.thankHint")}><Button asChild variant="outline" size="sm" className={FOOT_BUTTON}><a href={thanks} target="_blank" rel="noopener noreferrer"><ThumbsUp aria-hidden className="h-4 w-4" />{t("answer.thank")}</a></Button></Hint>}
          {person.id && <Button asChild variant="outline" size="sm" className={FOOT_BUTTON}><Link href={`/contacts/${person.id}`}><User aria-hidden className="h-4 w-4" />{t("answer.open")}</Link></Button>}
          {answer.ticket && <Button asChild variant="outline" size="sm" className={FOOT_BUTTON}><Link href={`/tickets/${answer.ticket.id}`}>{t("answer.ticket", { number: answer.ticket.number })}</Link></Button>}
        </footer>
      )}
    </article>
  )
}

const CHANNEL: Record<string, "channelEmail"> = Object.fromEntries(Object.entries({ email: "channelEmail", sms: "channelSms", whatsapp: "channelWhatsapp", web_chat: "channelWebChat", link: "channelLink", portal: "channelPortal" })) as Record<string, "channelEmail">
