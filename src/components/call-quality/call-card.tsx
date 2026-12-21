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
 * Made easy to understand (owner 2026-12-21, on the Zeytun card: «эти пункты я не понял… добавь и сделай более
 * интуитивно, интерактивно, красиво»): «Bu səhifə necə yaranıb?» on top, «Bu nədir?» on every block
 * (explain.tsx), «Bu zəngdə» that takes the reader to a block, numbers drawn as bars, and every «replika N» —
 * from a signal, a turning point, a point of the line, a checklist answer — scrolls to that turn and lights it
 * up; a signal's chip in the conversation goes back to the signal.
 *
 * Reads GET /api/v1/conversation-insights/calls/[id] (src/lib/call-quality/store.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import {
  Activity, AlertCircle, AlertTriangle, ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, CheckCircle2, CircleHelp, ClipboardCheck, Clock,
  CornerDownRight, Loader2, MessageSquareQuote, MessagesSquare, Play, Ruler, Sparkles, Star, XCircle, type LucideIcon,
} from "lucide-react"
import { MotionCard } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import { formatDateTime } from "@/lib/format-date"
import type { BoardSignal, CallCard as Card } from "@/lib/call-quality/store"
import { ATTENTION_SEVERITIES, SIGNAL_KINDS, type Mood, type SignalStatus } from "@/lib/call-quality/types"
import { BADGE, MOOD_TONE, SEVERITY_ICON, SEVERITY_TONE, clockText, durationText, measureText, moodText, severityText, signalShort, signalText, speakerText } from "./words"
import { MOOD_CIRCLE, MoodFace, MoodWord } from "./mood-face"
import { MoodLine } from "./mood-line"
import { SignalReview } from "./signal-review"
import { ChecklistBlock } from "./checklist-block"
import { BlockHeader, EXPLAINED_BLOCKS, type ExplainedBlock } from "./explain"
import { CardGuide, CardSections, type SectionPill } from "./card-guide"
import { INSIGHTS_PATH, noteOpened, placeInQueue, queueSnapshot, rememberedHref } from "./queue-walk"

const DATE_LOCALE: Record<string, string> = { az: "az-AZ", ru: "ru-RU", en: "en-GB" }
/** What the tab remembers does not change while the card is open: nothing to subscribe to. */
const neverChanges = () => () => {}

/** The ring a block or a turn wears for a moment after the reader was taken to it. */
const FLASH = "ring-2 ring-primary/60 ring-offset-2 ring-offset-background"

function Shelf({ block, icon, title, sub, children, testId, open, onToggle, flash }: {
  block: ExplainedBlock
  icon: LucideIcon
  title: string
  sub: string
  children: ReactNode
  testId: string
  open: boolean
  onToggle: () => void
  flash: boolean
}) {
  return (
    <MotionCard surface="card" className={`p-4 scroll-mt-20 transition-shadow ${flash ? FLASH : ""}`} id={`section-${block}`} data-testid={testId}>
      <BlockHeader block={block} icon={icon} title={title} sub={sub} open={open} onToggle={onToggle} />
      <div className="space-y-3 text-sm">{children}</div>
    </MotionCard>
  )
}

function Row({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="font-medium">{children}</div>
    </div>
  )
}

/** The customer at one moment of the call: their face in a circle, the word under it, and which moment. */
function MoodStop({ mood, word, when, strong = false }: { mood: Mood; word: string; when: string; strong?: boolean }) {
  return (
    <div className="flex flex-col items-center text-center gap-1 min-w-0">
      <span className={`w-11 h-11 rounded-full ring-1 flex items-center justify-center ${MOOD_CIRCLE[mood]} ${strong ? "ring-2" : ""}`}>
        <MoodFace mood={mood} className="w-6 h-6" />
      </span>
      <span className={`text-xs ${MOOD_TONE[mood]} ${strong ? "font-semibold" : ""}`}>{word}</span>
      <span className="text-[11px] text-muted-foreground">{when}</span>
    </div>
  )
}

const OUTCOME_LOOK: Record<string, { icon: LucideIcon; tone: string }> = {
  resolved: { icon: CheckCircle2, tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200" },
  next_step: { icon: CornerDownRight, tone: "bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-200" },
  unresolved: { icon: XCircle, tone: "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-200" },
  unclear: { icon: CircleHelp, tone: "bg-muted text-muted-foreground" },
}
const CONFIDENCE_BARS: Record<string, number> = { low: 1, medium: 2, high: 3 }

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

/** The icon of each block — on its header and on its pill in «Bu zəngdə». */
const BLOCK_ICON: Record<ExplainedBlock, LucideIcon> = {
  course: Activity, measured: Ruler, said: MessageSquareQuote, judged: Sparkles, checklist: ClipboardCheck, transcript: MessagesSquare,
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

  /** Which blocks have their «Bu nədir?» open. */
  const [explained, setExplained] = useState<Partial<Record<ExplainedBlock, boolean>>>({})
  const toggleExplain = (block: ExplainedBlock) => () => setExplained((current) => ({ ...current, [block]: !current[block] }))

  /**
   * Taking the reader to a place of the card: it scrolls there and wears a ring for a moment, so the eye finds
   * it. The anchors keep their «#turn-3» — without a script, or opened in a new tab, the browser still goes.
   */
  const [flash, setFlash] = useState<string | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (flashTimer.current) clearTimeout(flashTimer.current)
  }, [])
  const goTo = useCallback((id: string) => {
    // jsdom has no scrolling; a browser without smooth scrolling jumps.
    document.getElementById(id)?.scrollIntoView?.({ behavior: "smooth", block: id.startsWith("section-") ? "start" : "center" })
    setFlash(id)
    if (flashTimer.current) clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setFlash(null), 2400)
  }, [])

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

  // The blocks this call has, in the order they stand: «Bu zəngdə» and «Hər bloku izah et» know only these.
  const present: ExplainedBlock[] = EXPLAINED_BLOCKS.filter((block) =>
    block === "checklist" ? Boolean(card.checklist) : block === "transcript" ? card.turns.length > 0 : Boolean(result))
  const allOpen = present.length > 0 && present.every((block) => explained[block])
  const explainAll = (open: boolean) => setExplained(Object.fromEntries(present.map((block) => [block, open])))
  const checklistAnswered = card.checklist ? card.checklist.yes + card.checklist.no : 0
  const pills: SectionPill[] = present.map((block) => ({
    block,
    icon: BLOCK_ICON[block],
    count: block === "said" ? said.filter((signal) => signal.status !== "dismissed").length
      : block === "checklist" && checklistAnswered > 0 ? t("checklist.score", { yes: card.checklist!.yes, all: checklistAnswered })
        : block === "transcript" ? card.turns.length
          : undefined,
  }))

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

  /** «replika 4» that takes the reader to the turn and lights it up. */
  const turnLink = (turn: number, label: ReactNode = t("turnNo", { n: turn + 1 })) => (
    <a
      href={`#turn-${turn}`}
      onClick={(event) => {
        event.preventDefault()
        goTo(`turn-${turn}`)
      }}
      className="underline underline-offset-2 hover:text-foreground"
    >
      {label}
    </a>
  )
  const flashOn = (id: string) => (flash === id ? FLASH : "")

  const signalBlock = (signal: BoardSignal) => {
    const SevIcon = SEVERITY_ICON[signal.severity]
    const dismissedNow = signal.status === "dismissed"
    return (
      <div
        key={signal.id}
        id={`signal-${signal.id}`}
        className={`scroll-mt-24 rounded-xl border border-border border-l-4 p-3 transition-shadow ${SEVERITY_TONE[dismissedNow ? "info" : signal.severity].edge} ${dismissedNow ? "opacity-60" : ""} ${flashOn(`signal-${signal.id}`)}`}
        data-testid={`card-signal-${signal.kind}`}
      >
        <p className="font-medium flex items-start gap-2">
          <span className={`${BADGE} ${SEVERITY_TONE[signal.severity].badge} shrink-0`} title={severityText(t, signal.severity)}>
            <SevIcon className="w-3 h-3" aria-hidden="true" /><span className="sr-only">{severityText(t, signal.severity)}</span>
          </span>
          <span>{signalText(t, signal.kind)}</span>
        </p>
        {signal.measure && (
          <p className="text-sm mt-1 flex items-center gap-2 flex-wrap">
            <span>{measureText(t, signal.kind, signal.measure.value)}</span>
            {signal.measure.atMs !== null && <span className="text-xs text-muted-foreground">{moment(signal.measure.atMs, `card-signal-${signal.kind}-at`)}</span>}
          </p>
        )}
        {signal.quote && (
          <div className="mt-2">
            <blockquote className="rounded-lg bg-muted/60 px-3 py-2 text-sm">«{signal.quote}»</blockquote>
            <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1.5 flex-wrap">
              {signal.speaker && <span>{speakerText(t, signal.speaker, card.callMode)}</span>}
              {signal.turnIndex !== null && (
                <>
                  {signal.speaker && <span aria-hidden="true">·</span>}
                  {turnLink(signal.turnIndex, `${t("showInConversation")} · ${t("turnNo", { n: signal.turnIndex + 1 })}`)}
                </>
              )}
            </p>
          </div>
        )}
        <div className="mt-2">
          <SignalReview signalId={signal.id} status={signal.status} mayReview={card.mayReview} onDecided={decided} measured={SIGNAL_KINDS[signal.kind].from === "measured"} />
        </div>
      </div>
    )
  }

  /** One line of the measured table: the operator's number and the customer's, side by side. */
  const pair = (label: string, operator: ReactNode, customer: ReactNode, testId: string) => (
    <tr className="border-t border-border" data-testid={testId}>
      <th scope="row" className="py-1.5 pr-2 text-left text-xs font-normal text-muted-foreground">{label}</th>
      <td className="py-1.5 px-2 text-right font-medium tabular-nums">{operator}</td>
      <td className="py-1.5 pl-2 text-right font-medium tabular-nums">{customer}</td>
    </tr>
  )

  const outcomeLook = card.outcome ? OUTCOME_LOOK[card.outcome] ?? OUTCOME_LOOK.unclear : null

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

      {present.length > 0 && <CardGuide allOpen={allOpen} onExplainAll={explainAll} />}
      <CardSections pills={pills} onGo={(block) => goTo(`section-${block}`)} />

      {why.length > 0 && (() => {
        const WhyIcon = SEVERITY_ICON[why[0].severity]
        return (
          <MotionCard surface="card" className={`p-4 mb-4 border-l-4 ${SEVERITY_TONE[why[0].severity].edge}`} data-testid="card-why">
            <div className="text-sm flex items-start gap-2 flex-wrap">
              <span className={`${BADGE} ${SEVERITY_TONE[why[0].severity].badge}`}><WhyIcon className="w-3 h-3" aria-hidden="true" />{severityText(t, why[0].severity)}</span>
              <strong>{t("whyHere")}</strong>
              <ul className="flex gap-1.5 flex-wrap basis-full">
                {why.map((signal) => (
                  <li key={signal.id}>
                    <button
                      type="button"
                      onClick={() => goTo(`signal-${signal.id}`)}
                      className="px-2.5 py-1 rounded-full bg-muted text-sm hover:bg-muted/70 hover:underline underline-offset-2"
                      title={t("showSignal")}
                    >
                      {signalText(t, signal.kind)}
                    </button>
                  </li>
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
          <MotionCard surface="card" className={`p-4 mb-4 scroll-mt-20 transition-shadow ${flashOn("section-course")}`} id="section-course" data-testid="card-course">
            <BlockHeader block="course" icon={BLOCK_ICON.course} title={t("courseTitle")} sub={t("courseHint")} open={Boolean(explained.course)} onToggle={toggleExplain("course")} />
            <MoodLine
              turns={card.turns}
              moods={result.moods}
              turningPoints={result.turningPoints}
              labels={{ pleased: t("moodVeryPleased"), neutral: t("moodNeutral"), upset: t("moodVeryUpset"), customer: t("speakerCustomer"), operator: operatorName, point: (turn) => t("turnNo", { n: turn + 1 }) }}
              onPick={(turn) => goTo(`turn-${turn}`)}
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
                      <span className="text-xs text-muted-foreground">{turnLink(point.turn, `${t("customerSaid")} · ${t("turnNo", { n: point.turn + 1 })}`)}</span>
                      <span className="block">«{point.customerQuote}»</span>
                    </p>
                  </li>
                ))}
              </ol>
            )}
            {result.turningPoints.length > 0 && <p className="text-xs text-muted-foreground mt-3">{t("turningNote")}</p>}
          </MotionCard>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-4">
            <Shelf block="measured" icon={BLOCK_ICON.measured} title={t("measuredTitle")} sub={t("measuredSub")} testId="shelf-measured" open={Boolean(explained.measured)} onToggle={toggleExplain("measured")} flash={flash === "section-measured"}>
              {/* Where the two tracks were measured, the share is of the time each spoke; otherwise of the words. */}
              <div data-testid="card-talk-share">
                <p className="text-xs text-muted-foreground mb-1.5">{t("talkShare")}</p>
                <div className="flex h-3 rounded-full overflow-hidden bg-muted" aria-hidden="true">
                  <div className="bg-slate-400 dark:bg-slate-500" style={{ width: `${talkShare}%` }} />
                  <div className="bg-sky-500/80" style={{ width: `${100 - talkShare}%` }} />
                </div>
                <p className="mt-1 flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-slate-400 dark:bg-slate-500" aria-hidden="true" />{operatorName} <strong className="tabular-nums">{talkShare}%</strong></span>
                  <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-sky-500/80" aria-hidden="true" />{t("speakerCustomer")} <strong className="tabular-nums">{100 - talkShare}%</strong></span>
                </p>
              </div>
              <table className="w-full text-sm" data-testid="card-measured-table">
                <thead>
                  <tr className="text-xs text-muted-foreground">
                    <th scope="col"><span className="sr-only">{t("measuredTitle")}</span></th>
                    <th scope="col" className="pb-1 px-2 text-right font-medium">{operatorName}</th>
                    <th scope="col" className="pb-1 pl-2 text-right font-medium">{t("speakerCustomer")}</th>
                  </tr>
                </thead>
                <tbody>
                  {pair(t("words"), result.measured.operatorWords, result.measured.customerWords, "measured-words")}
                  {pair(t("turnsCount"), result.measured.operatorTurns, result.measured.customerTurns, "measured-turns")}
                </tbody>
                {timed && (
                  <tbody data-testid="card-timed">
                    {pair(t("talkTime"), clockText(timed.operatorTalk), clockText(timed.customerTalk), "measured-talk-time")}
                    {pair(t("interruptions"), timed.operatorInterruptions, timed.customerInterruptions, "measured-interruptions")}
                  </tbody>
                )}
              </table>
              <Row label={t("longestTurn", { name: operatorName })} testId="measured-longest-turn">{t("wordsCount", { count: result.measured.longestOperatorWords })}</Row>
              {timed && timed.longestSilence && timed.longestSilence.ms >= 3000 && (
                <Row label={t("longestSilence")} testId="measured-silence">
                  {t("secondsCount", { count: Math.round(timed.longestSilence.ms / 1000) })}{" · "}{moment(timed.longestSilence.from, "card-silence-at")}
                </Row>
              )}
              {timed && timed.operatorResponse !== null && (
                <Row label={t("answersAfter", { name: operatorName })} testId="measured-answers-after">{t("secondsShort", { seconds: (timed.operatorResponse / 1000).toFixed(1).replace(".", locale === "en" ? "." : ",") })}</Row>
              )}
              {counted.map(signalBlock)}
              <p className="text-xs text-muted-foreground pt-2 border-t border-border">{timed ? t("measuredFromTracks") : t("notMeasured")}</p>
            </Shelf>

            <Shelf block="said" icon={BLOCK_ICON.said} title={t("saidTitle")} sub={t("saidSub")} testId="shelf-said" open={Boolean(explained.said)} onToggle={toggleExplain("said")} flash={flash === "section-said"}>
              {said.length === 0 ? (
                <p className="text-muted-foreground flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />{t("saidNone")}</p>
              ) : said.map(signalBlock)}
            </Shelf>

            <Shelf block="judged" icon={BLOCK_ICON.judged} title={t("judgedTitle")} sub={t("judgedSub")} testId="shelf-judged" open={Boolean(explained.judged)} onToggle={toggleExplain("judged")} flash={flash === "section-judged"}>
              {card.moodStart !== null && card.moodEnd !== null && (
                <div data-testid="card-mood-journey">
                  <p className="text-xs text-muted-foreground mb-2">{t("moodCourse")}</p>
                  <div className="flex items-start justify-center gap-2">
                    <MoodStop mood={card.moodStart} word={moodText(t, card.moodStart)} when={t("moodAtStart")} />
                    {card.moodWorst !== null && card.moodWorst < card.moodStart && card.moodWorst < card.moodEnd && (
                      <>
                        <ArrowRight className="w-4 h-4 mt-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                        <MoodStop mood={card.moodWorst} word={moodText(t, card.moodWorst)} when={t("moodAtWorst")} />
                      </>
                    )}
                    <ArrowRight className="w-4 h-4 mt-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                    <MoodStop mood={card.moodEnd} word={moodText(t, card.moodEnd)} when={t("moodAtEnd")} strong />
                  </div>
                </div>
              )}
              {card.outcome && outcomeLook && (() => {
                const OutcomeIcon = outcomeLook.icon
                return (
                  <Row label={t("outcome")} testId="card-judged-outcome">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-sm ${outcomeLook.tone}`}>
                      <OutcomeIcon className="w-4 h-4" aria-hidden="true" />{t(`outcomes.${card.outcome}`)}
                    </span>
                  </Row>
                )
              })()}
              {course.map(signalBlock)}
              {result.good.length > 0 && (
                <div>
                  <p className="text-xs text-muted-foreground mb-1.5">{t("goodTitle", { name: operatorName })}</p>
                  <ul className="space-y-2">
                    {result.good.map((item, index) => (
                      <li key={`${item.kind}-${index}`} className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-2.5 dark:border-emerald-900 dark:bg-emerald-950/30" data-testid={`card-good-${item.kind}`}>
                        <p className="font-medium flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                          {t(`good.${item.kind}`)}
                        </p>
                        <p className="text-sm mt-1">«{item.quote}»</p>
                        <p className="text-xs text-muted-foreground mt-0.5">{turnLink(item.turn, `${t("showInConversation")} · ${t("turnNo", { n: item.turn + 1 })}`)}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="pt-2 border-t border-border flex items-center gap-2 text-xs text-muted-foreground" data-testid="card-confidence">
                <span>{t("confidence")}:</span>
                <span className="inline-flex items-end gap-0.5" aria-hidden="true">
                  {[1, 2, 3].map((bar) => (
                    <span key={bar} className={`w-1.5 rounded-sm ${bar <= (CONFIDENCE_BARS[result.confidence] ?? 0) ? "bg-violet-500" : "bg-muted"}`} style={{ height: `${4 + bar * 3}px` }} />
                  ))}
                </span>
                <span className="font-medium text-foreground">{t(`confidences.${result.confidence}`)}</span>
              </div>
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
          explainOpen={Boolean(explained.checklist)}
          onExplain={toggleExplain("checklist")}
          highlight={flashOn("section-checklist")}
          turnLink={(turn) => (
            <span className="inline-flex items-center gap-1.5">
              {/* Whose words they are: under a «no» the quote is the occasion, often the customer's. */}
              {card.turns[turn] && <span>{speakerText(t, card.turns[turn].speaker, card.callMode, card.turns[turn].ai)} ·</span>}
              {turnLink(turn)}
              {card.timings?.[turn] && moment(card.timings[turn][0])}
            </span>
          )}
        />
      )}

      {card.turns.length > 0 && (
        <MotionCard surface="card" className={`p-4 scroll-mt-20 transition-shadow ${flashOn("section-transcript")}`} id="section-transcript" data-testid="card-transcript">
          <BlockHeader block="transcript" icon={BLOCK_ICON.transcript} title={t("transcriptTitle")} open={Boolean(explained.transcript)} onToggle={toggleExplain("transcript")} />
          <p className="mb-4 flex items-center gap-x-4 gap-y-1 flex-wrap text-xs text-muted-foreground" data-testid="card-transcript-legend">
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-sky-100 ring-1 ring-sky-200 dark:bg-sky-950/60 dark:ring-sky-900" aria-hidden="true" />{t("legendCustomer")}</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-muted ring-1 ring-border" aria-hidden="true" />{t("legendOperator", { name: operatorName })}</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-amber-200/80 dark:bg-amber-500/40" aria-hidden="true" />{t("legendSignal")}</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-emerald-200/80 dark:bg-emerald-500/40" aria-hidden="true" />{t("legendGood")}</span>
          </p>
          <ol className="space-y-3">
            {card.turns.map((turn, index) => {
              const marks = standing.filter((signal) => signal.turnIndex === index)
              const mood = moodOf.get(index)
              const turning = turningOf.get(index)
              const mine = turn.speaker === "customer"
              const ring = flash === `turn-${index}` ? "ring-4 ring-primary/50" : marks.length > 0 ? `ring-2 ${SEVERITY_TONE[marks[0].severity].ring}` : "ring-2 ring-transparent"
              return (
                <li key={index} id={`turn-${index}`} className={`scroll-mt-24 flex flex-col ${mine ? "items-start" : "items-end"}`}>
                  <p className={`text-xs text-muted-foreground flex items-center gap-2 flex-wrap mb-1 ${mine ? "" : "justify-end"}`}>
                    <span className="tabular-nums">{index + 1}</span>
                    {card.timings?.[index] && moment(card.timings[index][0], `turn-time-${index}`)}
                    <span className={mine ? "font-semibold text-foreground" : ""}>{speakerText(t, turn.speaker, card.callMode, turn.ai)}</span>
                    {mood !== undefined && <MoodWord mood={mood} word={moodText(t, mood)} />}
                    {turning && <span className="px-1.5 rounded-full bg-muted font-semibold">{t("turningMark", { n: turning })}</span>}
                    {marks.map((signal) => (
                      <button
                        key={signal.id}
                        type="button"
                        onClick={() => goTo(`signal-${signal.id}`)}
                        className={`px-1.5 rounded-full hover:underline underline-offset-2 ${SEVERITY_TONE[signal.severity].badge}`}
                        title={t("showSignal")}
                      >
                        {signalShort(t, signal.kind)}
                      </button>
                    ))}
                  </p>
                  <p
                    className={`max-w-[85%] md:max-w-[70%] text-sm whitespace-pre-wrap px-3.5 py-2 rounded-2xl transition-shadow duration-300 ${ring} ${mine ? "bg-sky-50 dark:bg-sky-950/40 rounded-tl-sm" : "bg-muted rounded-tr-sm"}`}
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
