"use client"

/**
 * One call as the analysis read it (owner 2026-12-20, mockup screen 2): why it is in the queue, how the
 * conversation went — the customer's mood and the points where it turned, with what the operator had said
 * just before — and three shelves that are never mixed: MEASURED (counted, a fact), SAID (heard, each with
 * its quote) and the AI'S JUDGEMENT (an opinion a person may overrule). Below: the conversation itself.
 *
 * Made friendlier the same day as the board (owner: «сделай панель более дружелюбной»): the customer's mood
 * as a face, the three shelves with an icon each, and the conversation as a chat — the customer on the left,
 * the operator on the right — so it reads like the messenger everyone already knows.
 *
 * For the person who goes through the queue («Доделать четыре правки», the same day): the card knows the
 * queue it was opened from (queue-walk.ts) — «Növbəti zəng» above and below the conversation, the place in
 * the list, and a way back that leads to the same part of the queue at this call.
 *
 * Reads GET /api/v1/conversation-insights/calls/[id] (src/lib/call-quality/store.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import {
  AlertCircle, AlertTriangle, ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, Clock, Loader2, MessageSquareQuote, Play, Ruler,
  Sparkles, Star, type LucideIcon,
} from "lucide-react"
import { MotionCard } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import { formatDateTime } from "@/lib/format-date"
import type { BoardSignal, CallCard as Card } from "@/lib/call-quality/store"
import { ATTENTION_SEVERITIES, SIGNAL_KINDS, type Mood, type SignalStatus } from "@/lib/call-quality/types"
import { BADGE, SEVERITY_ICON, SEVERITY_TONE, clockText, durationText, measureText, moodText, severityText, signalShort, signalText, speakerText } from "./words"
import { MOOD_CIRCLE, MoodFace, MoodWord } from "./mood-face"
import { MoodLine } from "./mood-line"
import { SignalReview } from "./signal-review"
import { ChecklistBlock } from "./checklist-block"
import { INSIGHTS_PATH, noteOpened, placeInQueue, queueSnapshot, rememberedHref } from "./queue-walk"

const DATE_LOCALE: Record<string, string> = { az: "az-AZ", ru: "ru-RU", en: "en-GB" }
/** What the tab remembers does not change while the card is open: nothing to subscribe to. */
const neverChanges = () => () => {}

/** Each shelf in its own soft colour and icon: measured — a ruler, said — a quote, the AI's judgement — a spark. */
const SHELF_ACCENT = {
  measured: "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
  said: "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  judged: "bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300",
} as const

function Shelf({ icon: Icon, accent, title, sub, children, testId }: { icon: LucideIcon; accent: string; title: string; sub: string; children: ReactNode; testId: string }) {
  return (
    <MotionCard surface="card" className="p-4" data-testid={testId}>
      <div className="flex items-start gap-2.5 mb-3">
        <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${accent}`}><Icon className="w-4 h-4" aria-hidden="true" /></span>
        <div>
          <h3 className="text-sm font-semibold leading-5">{title}</h3>
          <p className="text-xs text-muted-foreground">{sub}</p>
        </div>
      </div>
      <div className="space-y-3 text-sm">{children}</div>
    </MotionCard>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="font-medium">{children}</div>
    </div>
  )
}

/** The turn's text with the quoted words marked. The quote is the transcript's own slice, so it is found as written. */
function Quoted({ text, quotes }: { text: string; quotes: Array<{ quote: string; good: boolean }> }) {
  const found = quotes.find((candidate) => candidate.quote && text.includes(candidate.quote))
  if (!found) return <>{text}</>
  const at = text.indexOf(found.quote)
  return (
    <>
      {text.slice(0, at)}
      <mark className={`text-inherit rounded px-0.5 ${found.good ? "bg-emerald-200/70 dark:bg-emerald-500/30" : "bg-amber-200/70 dark:bg-amber-500/30"}`}>{found.quote}</mark>
      {text.slice(at + found.quote.length)}
    </>
  )
}

export function CallCard({ callId }: { callId: string }) {
  const t = useTranslations("slice2.callQuality")
  const ti = useTranslations("slice2.conversationInsights")
  const locale = useLocale()
  const [card, setCard] = useState<Card | null>(null)
  const [state, setState] = useState<"loading" | "ready" | "missing" | "failed">("loading")
  // The queue this call was opened from and the way back to it — read in the browser, after hydration.
  const queue = useSyncExternalStore(neverChanges, queueSnapshot, () => "")
  const backHref = useSyncExternalStore(neverChanges, rememberedHref, () => INSIGHTS_PATH)
  const place = useMemo(() => placeInQueue(queue, callId), [queue, callId])
  const player = useRef<HTMLAudioElement | null>(null)
  useEffect(() => {
    noteOpened(callId)
  }, [callId])

  /**
   * Every read of the call and every change made on the card takes a number. Only the answer of the latest
   * read is shown, and only if nothing was changed on the card after that read began: an older answer would
   * put back what the person has just changed.
   */
  const reads = useRef(0)

  const load = useCallback(async () => {
    const read = ++reads.current
    setState("loading")
    try {
      const res = await fetch(`/api/v1/conversation-insights/calls/${callId}`, { cache: "no-store" })
      if (read !== reads.current) return
      if (res.status === 404) return setState("missing")
      const json = await res.json().catch(() => null)
      if (read !== reads.current) return
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      setCard(json.data as Card)
      setState("ready")
    } catch {
      if (read === reads.current) setState("failed")
    }
  }, [callId])

  useEffect(() => {
    void load()
  }, [load])

  /** The call read again after something was saved in it — quietly: what is on screen stays until the new arrives. */
  const refresh = useCallback(async () => {
    const read = ++reads.current
    try {
      const res = await fetch(`/api/v1/conversation-insights/calls/${callId}`, { cache: "no-store" })
      const json = await res.json().catch(() => null)
      if (read === reads.current && res.ok && json?.success) setCard(json.data as Card)
    } catch {
      // What was saved is saved; the card shows it on the next read.
    }
  }, [callId])

  const [keeping, setKeeping] = useState(false)
  /** A supervisor keeps the call as an example for the team, or takes it back. */
  async function keepExample(example: boolean) {
    setKeeping(true)
    try {
      const res = await fetch(`/api/v1/conversation-insights/calls/${callId}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ example }) })
      if (res.ok) {
        // A read that began before this was saved does not know of it.
        reads.current += 1
        setCard((current) => current && { ...current, example })
      }
    } catch {
      // The button stays as it was: nothing was kept.
    } finally {
      setKeeping(false)
    }
  }

  function decided(signalId: string, status: SignalStatus) {
    reads.current += 1
    setCard((current) => current && { ...current, signals: current.signals.map((signal) => (signal.id === signalId ? { ...signal, status } : signal)) })
  }

  const back = (
    <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
      <Link href={backHref} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground" data-testid="card-back">
        <ArrowLeft className="w-4 h-4" /> {t("back")}
      </Link>
      {place && (
        <nav className="flex items-center gap-2" aria-label={t("walkLabel")} data-testid="card-walk">
          {place.previous && (
            <Button asChild size="sm" variant="outline">
              <Link href={`${INSIGHTS_PATH}/${place.previous}`}><ArrowLeft aria-hidden="true" /> <span className="max-sm:sr-only">{t("walkPrevious")}</span></Link>
            </Button>
          )}
          <span className="text-xs text-muted-foreground tabular-nums">{t("walkPlace", { n: place.position, total: place.total })}</span>
          {place.next && (
            <Button asChild size="sm" variant="outline">
              <Link href={`${INSIGHTS_PATH}/${place.next}`}>{t("walkNext")} <ArrowRight aria-hidden="true" /></Link>
            </Button>
          )}
        </nav>
      )}
    </div>
  )

  if (state === "loading") {
    return (
      <div>
        {back}
        <MotionCard surface="card" className="p-12 text-center text-muted-foreground">
          <Loader2 className="w-6 h-6 animate-spin inline mr-2" />
          {t("loading")}
        </MotionCard>
      </div>
    )
  }
  if (state !== "ready" || !card) {
    return (
      <div>
        {back}
        <MotionCard surface="card" className="p-6 flex items-start gap-2 text-sm" data-testid="call-card-problem">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div>
            <p>{state === "missing" ? t("callMissing") : t("loadFailed")}</p>
            {state === "failed" && <Button size="sm" variant="outline" className="mt-2" onClick={() => void load()}>{t("retry")}</Button>}
          </div>
        </MotionCard>
      </div>
    )
  }

  const result = card.result
  const standing = card.signals.filter((signal) => signal.status !== "dismissed")
  const why = standing.filter((signal) => ATTENTION_SEVERITIES.includes(signal.severity))
  const said = card.signals.filter((signal) => SIGNAL_KINDS[signal.kind].from === "said")
  const course = card.signals.filter((signal) => SIGNAL_KINDS[signal.kind].from === "course")
  const counted = card.signals.filter((signal) => SIGNAL_KINDS[signal.kind].from === "measured")
  const timed = result?.timed ?? null
  const talkShare = timed ? timed.operatorTalkShare : result?.measured.operatorShare ?? 0
  const moodOf = new Map<number, Mood>((result?.moods ?? []).map((point) => [point.turn, point.mood]))
  const turningOf = new Map((result?.turningPoints ?? []).map((point, index) => [point.turn, index + 1]))
  const operatorName = card.callMode === "ai" ? t("speakerAi") : card.operator ?? t("speakerOperator")
  // What is marked in the conversation: the words of a standing signal, and — in green — what was done well.
  const quotesOf = (turn: number) => [
    ...standing.filter((signal) => signal.turnIndex === turn).map((signal) => ({ quote: signal.quote ?? "", good: signal.area === "good" })),
    ...(result?.good ?? []).filter((item) => item.turn === turn).map((item) => ({ quote: item.quote, good: true })),
  ]

  /** Play the recording from a moment of it. The player has not loaded anything yet: the moment is where it starts. */
  function playFrom(ms: number) {
    const audio = player.current
    if (!audio) return
    audio.currentTime = Math.max(0, ms / 1000)
    void audio.play().catch(() => undefined)
  }
  /** A moment of the call: a button that plays the recording from it, or just the time when there is no recording. */
  const moment = (ms: number, testId?: string) => card.hasRecording ? (
    <button type="button" onClick={() => playFrom(ms)} className="inline-flex items-center gap-0.5 tabular-nums underline underline-offset-2 hover:text-foreground" title={t("playFromHere")} aria-label={t("playFrom", { time: clockText(ms) })} data-testid={testId}>
      <Play className="w-3 h-3" aria-hidden="true" />{clockText(ms)}
    </button>
  ) : <span className="tabular-nums" data-testid={testId}>{clockText(ms)}</span>

  const signalBlock = (signal: BoardSignal) => (
    <div key={signal.id} className={`border-l-4 pl-3 ${SEVERITY_TONE[signal.status === "dismissed" ? "info" : signal.severity].edge} ${signal.status === "dismissed" ? "opacity-60" : ""}`} data-testid={`card-signal-${signal.kind}`}>
      <p className="font-medium">{signalText(t, signal.kind)}</p>
      {signal.measure && (
        <p className="text-sm mt-0.5 flex items-center gap-2 flex-wrap">
          <span>{measureText(t, signal.kind, signal.measure.value)}</span>
          {signal.measure.atMs !== null && <span className="text-xs text-muted-foreground">{moment(signal.measure.atMs, `card-signal-${signal.kind}-at`)}</span>}
        </p>
      )}
      {signal.quote && (
        <p className="text-sm mt-0.5">
          <span className="text-xs text-muted-foreground">
            {signal.speaker ? speakerText(t, signal.speaker, card.callMode) : ""}
            {signal.turnIndex !== null && (
              <>
                {" · "}
                <a href={`#turn-${signal.turnIndex}`} className="underline underline-offset-2">{t("turnNo", { n: signal.turnIndex + 1 })}</a>
              </>
            )}
          </span>
          <span className="block">«{signal.quote}»</span>
        </p>
      )}
      <div className="mt-1.5">
        <SignalReview signalId={signal.id} status={signal.status} mayReview={card.mayReview} onDecided={decided} measured={SIGNAL_KINDS[signal.kind].from === "measured"} />
      </div>
    </div>
  )

  return (
    <div data-testid="call-card">
      {back}

      <MotionCard surface="card" className="p-5 mb-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="min-w-0 flex items-start gap-3">
            <span
              className={`w-12 h-12 rounded-full ring-1 hidden sm:flex items-center justify-center shrink-0 ${MOOD_CIRCLE[card.moodEnd ?? 0]}`}
              title={card.moodEnd !== null ? moodText(t, card.moodEnd) : undefined}
            >
              <MoodFace mood={card.moodEnd ?? 0} className="w-7 h-7" />
            </span>
            <div className="min-w-0">
              <h1 className="text-2xl font-bold truncate">{card.customer}</h1>
              <p className="text-sm text-muted-foreground mt-1 flex items-center gap-1.5 flex-wrap">
                {card.direction === "outbound" ? <ArrowUpRight className="w-4 h-4" /> : <ArrowDownLeft className="w-4 h-4" />}
                <span>{card.direction === "outbound" ? ti("directionOutbound") : ti("directionInbound")}</span>
                <span>·</span>
                <span>{formatDateTime(card.at, DATE_LOCALE[locale] ?? locale, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}</span>
                <span>·</span>
                <span>{durationText(t, card.durationSeconds)}</span>
                <span>·</span>
                <span>{t("operatorIs", { name: operatorName })}</span>
              </p>
              <div className="mt-2 flex gap-1.5 flex-wrap">
                {card.example && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200" data-testid="card-example">
                    <Star className="w-3 h-3" aria-hidden="true" />{t("checklist.exampleBadge")}
                  </span>
                )}
                {card.outcome && <span className="px-2 py-0.5 rounded-full text-xs bg-muted" data-testid="card-outcome">{t(`outcomes.${card.outcome}`)}</span>}
                {card.topics.map((topic, index) => <span key={`${topic}-${index}`} className="px-2 py-0.5 rounded-full text-xs bg-muted text-muted-foreground">{topic}</span>)}
              </div>
            </div>
          </div>
          {card.hasRecording && (
            <div className="min-w-0 max-w-full">
              <p className="text-xs text-muted-foreground mb-1">{t("recording")}</p>
              <audio ref={player} controls preload="none" src={`/api/v1/calls/${card.id}/recording`} className="h-9 w-[300px] max-w-full" data-testid="card-player" />
            </div>
          )}
        </div>
        {card.summary && <p className="text-sm mt-3 pt-3 border-t border-border">{card.summary}</p>}
        {card.mayReview && card.state === "analysed" && (
          <div className="mt-3 pt-3 border-t border-border flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
            <Button size="sm" variant={card.example ? "outline" : "ghost"} disabled={keeping} onClick={() => void keepExample(!card.example)} data-testid="card-example-toggle">
              <Star /> {card.example ? t("checklist.exampleDrop") : t("checklist.exampleKeep")}
            </Button>
            <span>{t("checklist.exampleHint")}</span>
          </div>
        )}
      </MotionCard>

      {why.length > 0 && (() => {
        const WhyIcon = SEVERITY_ICON[why[0].severity]
        return (
          <MotionCard surface="card" className={`p-4 mb-4 border-l-4 ${SEVERITY_TONE[why[0].severity].edge}`} data-testid="card-why">
            <div className="text-sm flex items-start gap-2 flex-wrap">
              <span className={`${BADGE} ${SEVERITY_TONE[why[0].severity].badge}`}><WhyIcon className="w-3 h-3" aria-hidden="true" />{severityText(t, why[0].severity)}</span>
              <strong>{t("whyHere")}</strong>
              <ul className="flex gap-1.5 flex-wrap basis-full">
                {why.map((signal) => (
                  <li key={signal.id} className="px-2.5 py-1 rounded-full bg-muted text-sm">{signalText(t, signal.kind)}</li>
                ))}
              </ul>
            </div>
          </MotionCard>
        )
      })()}

      {card.state !== "analysed" && (
        <MotionCard surface="card" className="p-4 mb-4 flex items-start gap-2 text-sm" data-testid={`card-state-${card.state}`}>
          <Clock className="w-5 h-5 text-muted-foreground shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">{t(`states.${card.state}.title`)}</p>
            <p className="text-muted-foreground">{t(`states.${card.state}.desc`)}</p>
          </div>
        </MotionCard>
      )}

      {card.transcriptChanged && (
        <MotionCard surface="card" className="p-3 mb-4 flex items-start gap-2 text-sm" data-testid="card-transcript-changed">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          {t("transcriptChanged")}
        </MotionCard>
      )}

      {result && (
        <>
          <MotionCard surface="card" className="p-4 mb-4" data-testid="card-course">
            <h2 className="text-sm font-semibold">{t("courseTitle")}</h2>
            <p className="text-xs text-muted-foreground mb-4">{t("courseHint")}</p>
            <MoodLine
              turns={card.turns}
              moods={result.moods}
              turningPoints={result.turningPoints}
              labels={{ pleased: t("moodVeryPleased"), neutral: t("moodNeutral"), upset: t("moodVeryUpset"), customer: t("speakerCustomer"), operator: operatorName, point: (turn) => t("turnNo", { n: turn + 1 }) }}
            />
            {result.turningPoints.length > 0 && (
              <ol className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
                {result.turningPoints.map((point, index) => (
                  <li key={point.turn} className="text-sm border border-border rounded-xl p-3 bg-muted/30" data-testid={`card-turning-${index + 1}`}>
                    <p className="font-medium flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-card border border-border text-xs font-bold flex items-center justify-center shrink-0">{index + 1}</span>
                      <span>
                        {point.direction === "down" ? t("turnDown") : t("turnUp")}{" "}
                        <MoodWord mood={point.from} word={moodText(t, point.from)} />
                        {" → "}
                        <MoodWord mood={point.to} word={moodText(t, point.to)} strong />
                      </span>
                    </p>
                    {point.operatorBefore && (
                      <p className="mt-1.5">
                        <span className="text-xs text-muted-foreground">{t("beforeOperator", { name: operatorName })}</span>
                        <span className="block">«{point.operatorBefore.quote}»</span>
                      </p>
                    )}
                    <p className="mt-1.5">
                      <a href={`#turn-${point.turn}`} className="text-xs text-muted-foreground underline underline-offset-2">{t("customerSaid")} · {t("turnNo", { n: point.turn + 1 })}</a>
                      <span className="block">«{point.customerQuote}»</span>
                    </p>
                  </li>
                ))}
              </ol>
            )}
            {result.turningPoints.length > 0 && <p className="text-xs text-muted-foreground mt-3">{t("turningNote")}</p>}
          </MotionCard>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-4">
            <Shelf icon={Ruler} accent={SHELF_ACCENT.measured} title={t("measuredTitle")} sub={t("measuredSub")} testId="shelf-measured">
              {/* Where the two tracks were measured, the share is of the time each spoke; otherwise of the words. */}
              <Row label={t("talkShare")}>{t("byBoth", { operator: `${talkShare}%`, customer: `${100 - talkShare}%`, name: operatorName })}</Row>
              <Row label={t("words")}>{t("byBoth", { operator: result.measured.operatorWords, customer: result.measured.customerWords, name: operatorName })}</Row>
              <Row label={t("turnsCount")}>{t("byBoth", { operator: result.measured.operatorTurns, customer: result.measured.customerTurns, name: operatorName })}</Row>
              <Row label={t("longestTurn", { name: operatorName })}>{t("wordsCount", { count: result.measured.longestOperatorWords })}</Row>
              {timed && (
                <div className="space-y-2 pt-2 border-t border-border" data-testid="card-timed">
                  <Row label={t("talkTime")}>{t("byBoth", { operator: clockText(timed.operatorTalk), customer: clockText(timed.customerTalk), name: operatorName })}</Row>
                  <Row label={t("interruptions")}>{t("byBoth", { operator: timed.operatorInterruptions, customer: timed.customerInterruptions, name: operatorName })}</Row>
                  {timed.longestSilence && timed.longestSilence.ms >= 3000 && (
                    <Row label={t("longestSilence")}>
                      {t("secondsCount", { count: Math.round(timed.longestSilence.ms / 1000) })}{" · "}{moment(timed.longestSilence.from, "card-silence-at")}
                    </Row>
                  )}
                  {timed.operatorResponse !== null && (
                    <Row label={t("answersAfter", { name: operatorName })}>{t("secondsShort", { seconds: (timed.operatorResponse / 1000).toFixed(1).replace(".", locale === "en" ? "." : ",") })}</Row>
                  )}
                </div>
              )}
              {counted.map(signalBlock)}
              <p className="text-xs text-muted-foreground pt-2 border-t border-border">{timed ? t("measuredFromTracks") : t("notMeasured")}</p>
            </Shelf>

            <Shelf icon={MessageSquareQuote} accent={SHELF_ACCENT.said} title={t("saidTitle")} sub={t("saidSub")} testId="shelf-said">
              {said.length === 0 ? <p className="text-muted-foreground">{t("saidNone")}</p> : said.map(signalBlock)}
            </Shelf>

            <Shelf icon={Sparkles} accent={SHELF_ACCENT.judged} title={t("judgedTitle")} sub={t("judgedSub")} testId="shelf-judged">
              {card.moodStart !== null && card.moodEnd !== null && (
                <Row label={t("moodCourse")}>
                  <MoodWord mood={card.moodStart} word={moodText(t, card.moodStart)} />
                  {card.moodWorst !== null && card.moodWorst < card.moodStart && card.moodWorst < card.moodEnd && (
                    <>
                      {" → "}
                      <MoodWord mood={card.moodWorst} word={moodText(t, card.moodWorst)} />
                    </>
                  )}
                  {" → "}
                  <MoodWord mood={card.moodEnd} word={moodText(t, card.moodEnd)} strong />
                </Row>
              )}
              {card.outcome && <Row label={t("outcome")}>{t(`outcomes.${card.outcome}`)}</Row>}
              {course.map(signalBlock)}
              {result.good.length > 0 && (
                <div>
                  <p className="text-xs text-muted-foreground mb-1">{t("goodTitle", { name: operatorName })}</p>
                  <ul className="space-y-2">
                    {result.good.map((item, index) => (
                      <li key={`${item.kind}-${index}`} className="border-l-4 border-l-emerald-500 pl-3" data-testid={`card-good-${item.kind}`}>
                        <p className="font-medium">{t(`good.${item.kind}`)}</p>
                        <p className="text-sm">
                          <a href={`#turn-${item.turn}`} className="text-xs text-muted-foreground underline underline-offset-2">{t("turnNo", { n: item.turn + 1 })}</a>
                          <span className="block">«{item.quote}»</span>
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-xs text-muted-foreground pt-2 border-t border-border">{t("confidence")}: {t(`confidences.${result.confidence}`)}</p>
            </Shelf>
          </div>
        </>
      )}

      {card.checklist && (
        <ChecklistBlock
          callId={card.id}
          checklist={card.checklist}
          operatorIsPerson={card.callMode !== "ai"}
          onSaved={() => void refresh()}
          turnLink={(turn) => (
            <span className="inline-flex items-center gap-1.5">
              {/* Whose words they are: under a «no» the quote is the occasion, often the customer's. */}
              {card.turns[turn] && <span>{speakerText(t, card.turns[turn].speaker, card.callMode, card.turns[turn].ai)} ·</span>}
              <a href={`#turn-${turn}`} className="underline underline-offset-2">{t("turnNo", { n: turn + 1 })}</a>
              {card.timings?.[turn] && moment(card.timings[turn][0])}
            </span>
          )}
        />
      )}

      {card.turns.length > 0 && (
        <MotionCard surface="card" className="p-4" data-testid="card-transcript">
          <h2 className="text-sm font-semibold mb-3">{t("transcriptTitle")}</h2>
          <ol className="space-y-3">
            {card.turns.map((turn, index) => {
              const marks = standing.filter((signal) => signal.turnIndex === index)
              const mood = moodOf.get(index)
              const turning = turningOf.get(index)
              const mine = turn.speaker === "customer"
              const ring = marks.length > 0 ? SEVERITY_TONE[marks[0].severity].ring : "ring-transparent"
              return (
                <li key={index} id={`turn-${index}`} className={`scroll-mt-24 flex flex-col ${mine ? "items-start" : "items-end"}`}>
                  <p className={`text-xs text-muted-foreground flex items-center gap-2 flex-wrap mb-1 ${mine ? "" : "justify-end"}`}>
                    <span className="tabular-nums">{index + 1}</span>
                    {card.timings?.[index] && moment(card.timings[index][0], `turn-time-${index}`)}
                    <span className={mine ? "font-semibold text-foreground" : ""}>{speakerText(t, turn.speaker, card.callMode, turn.ai)}</span>
                    {mood !== undefined && <MoodWord mood={mood} word={moodText(t, mood)} />}
                    {turning && <span className="px-1.5 rounded-full bg-muted font-semibold">{t("turningMark", { n: turning })}</span>}
                    {marks.map((signal) => (
                      <span key={signal.id} className={`px-1.5 rounded-full ${SEVERITY_TONE[signal.severity].badge}`}>{signalShort(t, signal.kind)}</span>
                    ))}
                  </p>
                  <p
                    className={`max-w-[85%] md:max-w-[70%] text-sm whitespace-pre-wrap px-3.5 py-2 rounded-2xl ring-2 ${ring} ${mine ? "bg-muted rounded-tl-sm" : "bg-primary/10 rounded-tr-sm"}`}
                  >
                    <Quoted text={turn.text} quotes={quotesOf(index)} />
                  </p>
                </li>
              )
            })}
          </ol>
        </MotionCard>
      )}

      {place && (
        <MotionCard surface="card" className="p-4 mt-4 flex items-center justify-between gap-3 flex-wrap" data-testid="card-next">
          <p className="text-sm text-muted-foreground">{place.next ? t("walkPlace", { n: place.position, total: place.total }) : t("walkLast")}</p>
          {place.next ? (
            <Button asChild size="sm">
              <Link href={`${INSIGHTS_PATH}/${place.next}`}>{t("walkNext")} <ArrowRight aria-hidden="true" /></Link>
            </Button>
          ) : (
            <Button asChild size="sm" variant="outline">
              <Link href={backHref}>{t("walkBack")}</Link>
            </Button>
          )}
        </MotionCard>
      )}
    </div>
  )
}
