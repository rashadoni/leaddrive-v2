"use client"

/**
 * «Diqqət tələb edənlər» — the first screen of «Söhbət analitikası» (owner 2026-12-20, mockup screen 1):
 * not four counters but a queue — which calls a supervisor should open and why, each with the words that
 * were said. To the right: how often the supervisor agreed with each kind of signal, and the rules the
 * analysis keeps.
 *
 * Made friendlier the same day (owner: «сделай панель более дружелюбной»): a greeting that says in plain words
 * what happened and what went well, tiles with their own colour and icon that open their part of the queue,
 * the customer's mood as a face, the quote as a chat bubble, and a calm «Hər şey qaydasındadır» when there
 * is nothing to look at. Nothing here is about one industry: the signals are the same for any company that
 * talks to customers on the phone.
 *
 * For the person who goes through the queue (owner the same day, «Доделать четыре правки»): a tile opens
 * exactly its own calls and brings the list in front of the person; the calls on screen are remembered, so the
 * call card can offer the next one and lead back to the call that was open; and the queue looks for new calls
 * by itself while the tab is seen — it says «N yeni zəng» and waits to be asked, never moving rows under a
 * hand.
 *
 * Every number comes from GET /api/v1/conversation-insights/quality (src/lib/call-quality/store.ts).
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import {
  AlertCircle, ArrowDownLeft, ArrowRight, ArrowUpRight, BadgeCheck, Bell, Frown, HeartHandshake, Headset, Hourglass, Info,
  ListFilter, Loader2, MessageSquareQuote, MessageSquareWarning, PhoneCall, Quote, RefreshCw, Scale, Sparkles, Star, Target,
  ThumbsUp, UserRound, type LucideIcon,
} from "lucide-react"
import { MotionCard } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import { formatDateTime } from "@/lib/format-date"
import { startVisibleInterval } from "@/lib/client/visible-interval"
import type { Board, BoardCall, BoardSignal } from "@/lib/call-quality/store"
import {
  ATTENTION_SEVERITIES, QUEUE_FILTERS, SIGNAL_KINDS, TRUST_MIN_REVIEWED, isTileFilter, signalFitsFilter,
  type BoardFilter, type QueueFilter, type SignalStatus,
} from "@/lib/call-quality/types"
import { BADGE, SEVERITY_ICON, SEVERITY_TONE, durationText, measureText, moodText, severityText, signalShort, signalText, speakerText } from "./words"
import { MOOD_CIRCLE, MoodFace, MoodWord } from "./mood-face"
import { SignalReview } from "./signal-review"
import { rememberQueue, takeOpened } from "./queue-walk"

const DATE_LOCALE: Record<string, string> = { az: "az-AZ", ru: "ru-RU", en: "en-GB" }
/** What a filter is called: a part of the queue by its chip, a tile's own calls by the tile. */
const FILTER_KEYS: Record<BoardFilter, string> = {
  attention: "filterAttention", customer: "filterCustomer", operator: "filterOperator", good: "filterGood", all: "filterAll",
  left_upset: "tileLeftUpset", complaint: "tileComplaint", conduct: "tileConduct",
}
const FILTER_ICONS: Record<QueueFilter, LucideIcon> = { attention: Bell, customer: UserRound, operator: Headset, good: Star, all: ListFilter }
/** How often an open tab asks whether new calls were analysed (the analysis itself runs every five minutes). */
const REFRESH_MS = 60_000

/** Each tile in its own soft colour, so the six numbers are told apart before they are read. */
const ACCENT = {
  sky: "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
  red: "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300",
  amber: "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  emerald: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  rose: "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
  violet: "bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300",
} as const

const RULES: Array<{ key: string; icon: LucideIcon }> = [
  { key: "rule1", icon: MessageSquareQuote },
  { key: "rule2", icon: Quote },
  { key: "rule3", icon: BadgeCheck },
  { key: "rule4", icon: Scale },
  { key: "rule5", icon: Hourglass },
]

/** The signal a call is in the queue for: an undecided urgent one first, then whatever is most serious. */
function mainSignal(call: BoardCall, filter: BoardFilter): BoardSignal | undefined {
  const fits = (signal: BoardSignal) => signalFitsFilter(signal, filter)
  return call.signals.find((signal) => signal.status === "open" && fits(signal)) ?? call.signals.find(fits) ?? call.signals[0]
}

/**
 * `filter` and `onFilter` let the page keep the choice (it writes it to the address); without them the board
 * keeps its own.
 */
export function QualityBoard({ days, filter: chosenFilter, onFilter }: { days: number; filter?: BoardFilter; onFilter?: (filter: BoardFilter) => void }) {
  const t = useTranslations("slice2.callQuality")
  const locale = useLocale()
  const [board, setBoard] = useState<Board | null>(null)
  const [ownFilter, setOwnFilter] = useState<BoardFilter>("attention")
  const filter = chosenFilter ?? ownFilter
  const setFilter = useCallback((next: BoardFilter) => {
    setOwnFilter(next)
    onFilter?.(next)
  }, [onFilter])
  // The filter the rows on screen were read for: while a new choice loads, the list is still the old one.
  const [shownFilter, setShownFilter] = useState<BoardFilter>(filter)
  // Calls the last look found that are not on screen. They wait to be asked for.
  const [fresh, setFresh] = useState(0)
  // The call the person came back from, marked for a moment.
  const [returnedTo, setReturnedTo] = useState<string | null>(null)
  const [flash, setFlash] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const queueRef = useRef<HTMLDivElement>(null)
  const shownIds = useRef<Set<string>>(new Set())
  const onScreen = useRef(false)
  const firstRead = useRef(true)
  const loadsInFlight = useRef(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  // The signal each call is shown for, fixed when the queue is read: after «Düzdür / Səhvdir» the row keeps
  // showing what was decided, with its «Geri qaytar», instead of moving on to the call's next signal.
  const [mains, setMains] = useState<Record<string, string>>({})
  const reads = useRef(0)
  const numberReads = useRef(0)
  // What is chosen now — for a read that starts after an answer arrived, when the choice may have moved on.
  const chosenNow = useRef({ days, filter })
  useEffect(() => {
    chosenNow.current = { days, filter }
  }, [days, filter])

  const fetchBoard = useCallback(async (period: number, chosen: BoardFilter): Promise<Board> => {
    const res = await fetch(`/api/v1/conversation-insights/quality?days=${period}&filter=${chosen}`, { cache: "no-store" })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.success) throw new Error(String(res.status))
    return json.data as Board
  }, [])

  /** Puts a read of the queue on screen and remembers its calls for the call card's «next call». */
  const show = useCallback((next: Board, chosen: BoardFilter) => {
    const ids = next.calls.map((call) => call.id)
    shownIds.current = new Set(ids)
    onScreen.current = true
    rememberQueue(ids)
    setBoard(next)
    setShownFilter(chosen)
    setFresh(0)
    setMains(Object.fromEntries(next.calls.flatMap((call) => { const main = mainSignal(call, chosen); return main ? [[call.id, main.id]] : [] })))
  }, [])

  // Only the newest read is applied: an answer that started earlier must not overwrite a later one.
  const load = useCallback(async (period: number, chosen: BoardFilter) => {
    const read = ++reads.current
    loadsInFlight.current += 1
    setLoading(true)
    try {
      const next = await fetchBoard(period, chosen)
      if (read !== reads.current) return
      show(next, chosen)
      setFailed(false)
      // Back from a call: the first read brings the person to the call they had open.
      if (firstRead.current) {
        firstRead.current = false
        const opened = takeOpened()
        if (opened && shownIds.current.has(opened)) setReturnedTo(opened)
      }
    } catch {
      if (read === reads.current) setFailed(true)
    } finally {
      loadsInFlight.current -= 1
      if (read === reads.current) setLoading(false)
    }
  }, [fetchBoard, show])

  useEffect(() => {
    void load(days, filter)
  }, [load, days, filter])

  /**
   * A look that does not disturb: after «Düzdür / Səhvdir» and once a minute while the tab is seen. The queue
   * stays as the supervisor left it — a decided call still shows its «Geri qaytar» — and only the numbers are
   * taken, for what is chosen NOW and never in the way of a read of the queue itself (a period or a filter
   * chosen meanwhile). Calls it found that are not on screen are counted and wait behind «N yeni zəng»;
   * an empty queue has nothing a person could be in the middle of, so it simply fills.
   */
  const refreshNumbers = useCallback(async () => {
    // A read of the queue on its way brings the numbers itself.
    if (!onScreen.current || loadsInFlight.current > 0) return
    const queueRead = reads.current
    const read = ++numberReads.current
    try {
      const chosen = chosenNow.current.filter
      const next = await fetchBoard(chosenNow.current.days, chosen)
      if (queueRead !== reads.current || read !== numberReads.current) return
      if (shownIds.current.size === 0 && next.calls.length > 0) return show(next, chosen)
      setBoard((current) => current && { ...current, tiles: next.tiles, trust: next.trust })
      setFresh(next.calls.filter((call) => !shownIds.current.has(call.id)).length)
    } catch {
      // The numbers stay as they were; a decision itself is saved.
    }
  }, [fetchBoard, show])

  useEffect(() => startVisibleInterval(() => void refreshNumbers(), REFRESH_MS), [refreshNumbers])

  useEffect(() => {
    if (!returnedTo) return
    const row = [...(rootRef.current?.querySelectorAll<HTMLElement>("[data-call-id]") ?? [])].find((element) => element.dataset.callId === returnedTo)
    if (row && typeof row.scrollIntoView === "function") row.scrollIntoView({ block: "center" })
    const timer = setTimeout(() => setReturnedTo(null), 2500)
    return () => clearTimeout(timer)
  }, [returnedTo])

  useEffect(() => {
    if (!flash) return
    const timer = setTimeout(() => setFlash(false), 1200)
    return () => clearTimeout(timer)
  }, [flash])

  /** A tile opens its calls and shows that it did: on a phone the queue starts below the tiles. */
  function openTile(next: BoardFilter) {
    setFilter(next)
    setFlash(true)
    const queue = queueRef.current
    if (!queue || typeof queue.scrollIntoView !== "function") return
    if (queue.getBoundingClientRect().top <= window.innerHeight * 0.6) return
    const calm = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
    queue.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" })
  }

  function decided(signalId: string, status: SignalStatus) {
    setBoard((current) => current && {
      ...current,
      calls: current.calls.map((call) => ({ ...call, signals: call.signals.map((signal) => (signal.id === signalId ? { ...signal, status } : signal)) })),
    })
    void refreshNumbers()
  }

  if (failed) {
    return (
      <MotionCard surface="card" className="p-4 flex items-start gap-2 text-sm" data-testid="quality-failed">
        <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
        <div>
          <p>{t("loadFailed")}</p>
          <Button size="sm" variant="outline" className="mt-2" onClick={() => void load(days, filter)}>{t("retry")}</Button>
        </div>
      </MotionCard>
    )
  }
  if (!board) {
    return (
      <MotionCard surface="card" className="p-12 text-center text-muted-foreground">
        <Loader2 className="w-6 h-6 animate-spin inline mr-2" />
        {t("loading")}
      </MotionCard>
    )
  }

  const { tiles } = board
  const nothingYet = tiles.analysed === 0
  // A tile is a shortcut: it opens the calls its number counts.
  const tileList: Array<{ id: string; label: string; value: string; hint: string; icon: LucideIcon; accent: string; opens: BoardFilter; tone?: string }> = [
    { id: "analysed", label: t("tileAnalysed"), value: tiles.readable > 0 ? `${Math.round((tiles.analysed / tiles.readable) * 100)}%` : "—", hint: t("tileAnalysedHint", { analysed: tiles.analysed, readable: tiles.readable }), icon: PhoneCall, accent: ACCENT.sky, opens: "all" },
    { id: "attention", label: t("tileAttention"), value: String(tiles.attention), hint: tiles.urgent > 0 ? t("tileAttentionHint", { count: tiles.urgent }) : t("tileAttentionNone"), icon: Bell, accent: tiles.urgent > 0 ? ACCENT.red : ACCENT.amber, opens: "attention", tone: tiles.urgent > 0 ? "text-red-700 dark:text-red-300" : undefined },
    { id: "left-upset", label: t("tileLeftUpset"), value: String(tiles.leftUpset), hint: t("tileLeftUpsetHint"), icon: Frown, accent: ACCENT.amber, opens: "left_upset" },
    { id: "saved", label: t("tileSaved"), value: String(tiles.saved), hint: t("tileSavedHint"), icon: HeartHandshake, accent: ACCENT.emerald, opens: "good", tone: tiles.saved > 0 ? "text-emerald-700 dark:text-emerald-300" : undefined },
    { id: "complaint", label: t("tileComplaint"), value: String(tiles.complaintIntent), hint: t("tileComplaintHint"), icon: MessageSquareWarning, accent: ACCENT.rose, opens: "complaint" },
    { id: "conduct", label: t("tileConduct"), value: String(tiles.operatorConduct), hint: t("tileConductHint"), icon: Headset, accent: ACCENT.violet, opens: "conduct" },
  ]

  return (
    <div data-testid="quality-board" ref={rootRef}>
      <MotionCard surface="card" className="p-5 mb-5 bg-gradient-to-br from-primary/5 via-card to-card" data-testid="quality-greeting">
        <div className="flex items-start gap-4">
          <span className="w-11 h-11 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="min-w-0" data-testid="quality-sentence">
            <p className="text-lg font-semibold">{nothingYet ? t("greetingNone") : t("greetingAnalysed", { readable: tiles.readable, analysed: tiles.analysed })}</p>
            {!nothingYet && (
              <p className="text-sm mt-1">
                {t("greetingLook", { count: tiles.attention })}
                {tiles.urgent > 0 && <span className="text-red-700 dark:text-red-300 font-medium"> {t("greetingUrgent", { count: tiles.urgent })}</span>}
              </p>
            )}
            {!nothingYet && tiles.saved > 0 && (
              <p className="text-sm mt-1 text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                <HeartHandshake className="w-4 h-4 shrink-0" aria-hidden="true" />
                {t("greetingSaved", { count: tiles.saved })}
              </p>
            )}
          </div>
        </div>
      </MotionCard>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 mb-5">
        {tileList.map((tile) => {
          const Icon = tile.icon
          const open = filter === tile.opens
          return (
            <button
              key={tile.id}
              type="button"
              data-testid={`quality-tile-${tile.id}`}
              title={t("tileOpens", { name: t(FILTER_KEYS[tile.opens]) })}
              aria-pressed={open}
              onClick={() => openTile(tile.opens)}
              className={`group flex flex-col text-left rounded-xl border bg-card text-card-foreground shadow-sm p-3 transition hover:shadow-md hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${open ? "border-primary/50 ring-2 ring-primary/30" : "border-border"}`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className={`block text-2xl font-bold tabular-nums ${tile.tone ?? ""}`}>{tile.value}</span>
                <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition group-hover:scale-110 ${tile.accent}`}>
                  <Icon className="w-4 h-4" aria-hidden="true" />
                </span>
              </span>
              <span className="block text-sm font-medium mt-1.5 leading-tight">{tile.label}</span>
              <span className="block text-xs text-muted-foreground mt-0.5">{tile.hint}</span>
            </button>
          )
        })}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] gap-5 items-start">
        <div className="min-w-0 scroll-mt-4" ref={queueRef}>
          <div className="flex gap-2 flex-wrap mb-3">
            {QUEUE_FILTERS.map((option) => {
              const Icon = FILTER_ICONS[option]
              return (
                <Button key={option} size="sm" variant={filter === option ? "selected" : "outline"} className="rounded-full" data-crm-filter="" data-testid={`quality-filter-${option}`} aria-pressed={filter === option} onClick={() => setFilter(option)}>
                  <Icon aria-hidden="true" /> {t(FILTER_KEYS[option])}
                </Button>
              )
            })}
            {loading && <Loader2 className="w-4 h-4 animate-spin self-center text-muted-foreground" />}
          </div>

          {(board.calls.length > 0 || isTileFilter(shownFilter)) && (
            <p
              className={`text-sm mb-3 px-2 py-1 -mx-2 rounded-lg transition-colors duration-700 ${flash ? "bg-primary/10" : "bg-transparent"}`}
              data-testid="quality-shown"
              aria-live="polite"
            >
              <span className="font-semibold">{t(FILTER_KEYS[shownFilter])}</span>
              <span className="text-muted-foreground"> · {t("shownCount", { count: board.calls.length })}</span>
            </p>
          )}
          {fresh > 0 && (
            <Button size="sm" variant="outline" className="rounded-full mb-3" data-testid="quality-fresh" onClick={() => void load(days, filter)}>
              <RefreshCw aria-hidden="true" /> {t("freshCalls", { count: fresh })}
            </Button>
          )}

          {board.calls.length === 0 ? (
            nothingYet ? (
              <MotionCard surface="card" className="p-6" data-testid="quality-empty">
                <p className="font-semibold">{t("emptyNoAnalysisTitle")}</p>
                <ol className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-3">
                  {([["step1", PhoneCall], ["step2", Sparkles], ["step3", Bell]] as const).map(([key, Icon], index) => (
                    <li key={key} className="rounded-xl bg-muted/50 p-3 flex items-start gap-3 text-sm">
                      <span className="w-8 h-8 rounded-full bg-card border border-border flex items-center justify-center shrink-0">
                        <Icon className="w-4 h-4 text-primary" aria-hidden="true" />
                      </span>
                      <span><span className="text-xs text-muted-foreground block">{index + 1}</span>{t(key)}</span>
                    </li>
                  ))}
                </ol>
                <p className="text-sm text-muted-foreground mt-4">{t("emptyNoAnalysisDesc")}</p>
              </MotionCard>
            ) : shownFilter === "attention" ? (
              <MotionCard surface="card" className="p-10 text-center" data-testid="quality-empty">
                <span className={`w-14 h-14 rounded-full mx-auto mb-3 flex items-center justify-center ${ACCENT.emerald}`}>
                  <ThumbsUp className="w-7 h-7" aria-hidden="true" />
                </span>
                <p className="font-semibold">{t("emptyCalmTitle")}</p>
                <p className="text-sm text-muted-foreground mt-1 max-w-xl mx-auto">{t("emptyCalmDesc")}</p>
                {tiles.saved > 0 && (
                  <Button size="sm" variant="outline" className="mt-4" onClick={() => setFilter("good")}>
                    <Star aria-hidden="true" /> {t("emptyCalmGood")}
                  </Button>
                )}
              </MotionCard>
            ) : (
              <MotionCard surface="card" className="p-10 text-center" data-testid="quality-empty">
                <span className="w-14 h-14 rounded-full mx-auto mb-3 flex items-center justify-center bg-muted text-muted-foreground">
                  <ListFilter className="w-6 h-6" aria-hidden="true" />
                </span>
                <p className="font-semibold">{t("emptyAttentionTitle")}</p>
                <p className="text-sm text-muted-foreground mt-1 max-w-xl mx-auto">{t("emptyAttentionDesc")}</p>
              </MotionCard>
            )
          ) : (
            <div className="space-y-3">
              {board.calls.map((call) => {
                const main = call.signals.find((signal) => signal.id === mains[call.id]) ?? mainSignal(call, shownFilter)
                if (!main) return null
                const others = call.signals.filter((signal) => signal.id !== main.id && signal.status !== "dismissed")
                const shown = main.status === "open" || !ATTENTION_SEVERITIES.includes(main.severity) ? main.severity : "info"
                const tone = SEVERITY_TONE[shown]
                const SeverityIcon = SEVERITY_ICON[shown]
                const face = call.moodEnd ?? 0
                return (
                  // The call the person came back from is outlined, not ringed: the workspace gives every card
                  // its own box-shadow, and a ring is a box-shadow.
                  <MotionCard
                    key={call.id}
                    surface="card"
                    className={`p-4 border-l-4 transition hover:shadow-md ${tone.edge} ${returnedTo === call.id ? "outline outline-2 outline-offset-2 outline-primary/60" : ""}`}
                    data-testid={`quality-call-${call.id}`}
                    data-call-id={call.id}
                    data-returned={returnedTo === call.id ? "" : undefined}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={`w-11 h-11 rounded-full ring-1 hidden sm:flex items-center justify-center shrink-0 ${MOOD_CIRCLE[face]}`}
                        title={call.moodEnd !== null ? moodText(t, call.moodEnd) : undefined}
                      >
                        <MoodFace mood={face} className="w-6 h-6" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-col sm:flex-row items-start sm:justify-between gap-2 sm:gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap text-xs">
                              <span className={`${BADGE} ${tone.badge}`}>
                                <SeverityIcon className="w-3 h-3" aria-hidden="true" />
                                {severityText(t, main.severity)}
                              </span>
                              {call.moodStart !== null && call.moodEnd !== null && (
                                <span className="inline-flex items-center gap-1 text-muted-foreground" data-testid="quality-mood">
                                  <MoodWord mood={call.moodStart} word={moodText(t, call.moodStart)} />
                                  <ArrowRight className="w-3 h-3" aria-hidden="true" />
                                  <MoodWord mood={call.moodEnd} word={moodText(t, call.moodEnd)} strong />
                                </span>
                              )}
                            </div>
                            <Link href={`/voip/insights/${call.id}`} className="block mt-1.5 font-semibold hover:underline">
                              {signalText(t, main.kind)}
                            </Link>
                            <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1.5 flex-wrap">
                              {call.direction === "outbound" ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownLeft className="w-3.5 h-3.5" />}
                              <span className="text-foreground">{call.customer}</span>
                              <span>·</span>
                              <span>{durationText(t, call.durationSeconds)}</span>
                              <span>·</span>
                              <span>{formatDateTime(call.at, DATE_LOCALE[locale] ?? locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                              <span>·</span>
                              <span>{call.callMode === "ai" ? t("speakerAi") : call.operator ?? t("speakerOperator")}</span>
                            </p>
                          </div>
                          <Button asChild size="sm" variant="outline" className="shrink-0 order-last sm:order-none">
                            <Link href={`/voip/insights/${call.id}`}>{t("openCall")} <ArrowRight aria-hidden="true" /></Link>
                          </Button>
                        </div>
                        {main.quote && (
                          <div className="mt-2.5" data-testid="quality-quote">
                            <p className="text-[11px] text-muted-foreground mb-0.5">
                              {main.speaker ? speakerText(t, main.speaker, call.callMode) : ""}
                              {main.turnIndex !== null ? ` · ${t("turnNo", { n: main.turnIndex + 1 })}` : ""}
                            </p>
                            <p className={`inline-block max-w-full rounded-2xl rounded-tl-sm px-3 py-2 text-sm ${main.speaker === "operator" ? "bg-primary/10" : "bg-muted"}`}>
                              «{main.quote}»
                            </p>
                          </div>
                        )}
                        {!main.quote && main.measure && (
                          <p className="mt-2 text-sm" data-testid="quality-measure">{measureText(t, main.kind, main.measure.value)}</p>
                        )}
                        {others.length > 0 && (
                          <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs text-muted-foreground">{t("alsoSaid")}</span>
                            {others.map((signal) => (
                              <span key={signal.id} className={`px-2 py-0.5 rounded-full text-xs ${SEVERITY_TONE[signal.severity].badge}`}>{signalShort(t, signal.kind)}</span>
                            ))}
                          </div>
                        )}
                        {(board.mayReview || main.status !== "open") && (
                          <div className="mt-3 pt-3 border-t border-border/70">
                            <SignalReview signalId={main.id} status={main.status} mayReview={board.mayReview} onDecided={decided} measured={SIGNAL_KINDS[main.kind].from === "measured"} />
                          </div>
                        )}
                      </div>
                    </div>
                  </MotionCard>
                )
              })}
              {board.more && <p className="text-xs text-muted-foreground">{t("moreCalls")}</p>}
            </div>
          )}
        </div>

        <aside className="space-y-4">
          {board.mayReview && <MotionCard surface="card" className="p-4" data-testid="quality-trust">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <span className={`w-7 h-7 rounded-lg flex items-center justify-center ${ACCENT.sky}`}><Target className="w-4 h-4" aria-hidden="true" /></span>
              {t("trustTitle")}
            </h3>
            <p className="text-xs text-muted-foreground mt-1.5 mb-3">{t("trustSub")}</p>
            {board.trust.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t("trustEmpty", { count: TRUST_MIN_REVIEWED })}</p>
            ) : (
              <ul className="space-y-2">
                {board.trust.map((row) => (
                  <li key={row.kind} className="text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate">{signalShort(t, row.kind)}</span>
                      <span className="tabular-nums font-medium">{row.share === null ? "—" : `${row.share}%`}</span>
                    </div>
                    {row.share === null ? (
                      <p className="text-xs text-muted-foreground">{t("trustFew", { count: row.confirmed + row.dismissed, need: TRUST_MIN_REVIEWED })}</p>
                    ) : (
                      <div className="h-1.5 rounded-full bg-muted mt-1 overflow-hidden">
                        <div className={row.share >= 60 ? "h-full rounded-full bg-emerald-500" : "h-full rounded-full bg-amber-500"} style={{ width: `${row.share}%` }} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </MotionCard>}

          <MotionCard surface="card" className="p-4" data-testid="quality-rules">
            <h3 className="text-sm font-semibold mb-3">{t("rulesTitle")}</h3>
            <ul className="space-y-2.5 text-xs text-muted-foreground">
              {RULES.map(({ key, icon: Icon }) => (
                <li key={key} className="flex items-start gap-2.5">
                  <Icon className="w-4 h-4 shrink-0 text-primary/80" aria-hidden="true" />
                  <span>{t(key)}</span>
                </li>
              ))}
            </ul>
            <p className={`text-xs mt-3 rounded-lg p-2.5 flex items-start gap-2 ${ACCENT.sky}`}>
              <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t("scopeNote")}</span>
            </p>
          </MotionCard>
        </aside>
      </div>
    </div>
  )
}
