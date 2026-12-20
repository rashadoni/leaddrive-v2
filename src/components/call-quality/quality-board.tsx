"use client"

/**
 * «Diqqət tələb edənlər» — the first screen of «Söhbət analitikası» (owner 2026-12-20, mockup screen 1):
 * not four counters but a queue — which calls a supervisor should open and why, each with the words that
 * were said. To the right: how often the supervisor agreed with each kind of signal, and the rules the
 * analysis keeps.
 *
 * Every number comes from GET /api/v1/conversation-insights/quality (src/lib/call-quality/store.ts).
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { AlertCircle, ArrowDownLeft, ArrowRight, ArrowUpRight, Loader2, ShieldCheck } from "lucide-react"
import { MotionCard } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import { formatDateTime } from "@/lib/format-date"
import type { Board, BoardCall, BoardFilter, BoardSignal } from "@/lib/call-quality/store"
import { ATTENTION_SEVERITIES, TRUST_MIN_REVIEWED, type SignalStatus } from "@/lib/call-quality/types"
import { MOOD_TONE, SEVERITY_TONE, durationText, moodText, severityText, signalShort, signalText, speakerText } from "./words"
import { SignalReview } from "./signal-review"

const DATE_LOCALE: Record<string, string> = { az: "az-AZ", ru: "ru-RU", en: "en-GB" }
const FILTERS: BoardFilter[] = ["attention", "customer", "operator", "good", "all"]
const FILTER_KEYS: Record<BoardFilter, string> = { attention: "filterAttention", customer: "filterCustomer", operator: "filterOperator", good: "filterGood", all: "filterAll" }

/** The signal a call is in the queue for: an undecided urgent one first, then whatever is most serious. */
function mainSignal(call: BoardCall, filter: BoardFilter): BoardSignal | undefined {
  const fits = (signal: BoardSignal) =>
    filter === "good" ? signal.area === "good" : filter === "customer" || filter === "operator" ? signal.area === filter : true
  return call.signals.find((signal) => signal.status === "open" && fits(signal)) ?? call.signals.find(fits) ?? call.signals[0]
}

export function QualityBoard({ days }: { days: number }) {
  const t = useTranslations("slice2.callQuality")
  const locale = useLocale()
  const [board, setBoard] = useState<Board | null>(null)
  const [filter, setFilter] = useState<BoardFilter>("attention")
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

  // Only the newest read is applied: an answer that started earlier must not overwrite a later one.
  const load = useCallback(async (period: number, chosen: BoardFilter) => {
    const read = ++reads.current
    setLoading(true)
    try {
      const next = await fetchBoard(period, chosen)
      if (read !== reads.current) return
      setBoard(next)
      setMains(Object.fromEntries(next.calls.flatMap((call) => { const main = mainSignal(call, chosen); return main ? [[call.id, main.id]] : [] })))
      setFailed(false)
    } catch {
      if (read === reads.current) setFailed(true)
    } finally {
      if (read === reads.current) setLoading(false)
    }
  }, [fetchBoard])

  useEffect(() => {
    void load(days, filter)
  }, [load, days, filter])

  /**
   * After «Düzdür / Səhvdir» the queue stays as the supervisor left it — the decided call still shows its
   * «Geri qaytar» — and only the numbers are read again: for what is chosen NOW, and never in the way of a
   * read of the queue itself (a period or a filter chosen while the decision was being saved).
   */
  const refreshNumbers = useCallback(async () => {
    const queueRead = reads.current
    const read = ++numberReads.current
    try {
      const next = await fetchBoard(chosenNow.current.days, chosenNow.current.filter)
      if (queueRead !== reads.current || read !== numberReads.current) return
      setBoard((current) => current && { ...current, tiles: next.tiles, trust: next.trust })
    } catch {
      // The numbers stay as they were; the decision itself is saved.
    }
  }, [fetchBoard])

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
  const tileList: Array<{ id: string; label: string; value: string; hint: string; tone?: string }> = [
    { id: "analysed", label: t("tileAnalysed"), value: tiles.readable > 0 ? `${Math.round((tiles.analysed / tiles.readable) * 100)}%` : "—", hint: t("tileAnalysedHint", { analysed: tiles.analysed, readable: tiles.readable }) },
    { id: "attention", label: t("tileAttention"), value: String(tiles.attention), hint: tiles.urgent > 0 ? t("tileAttentionHint", { count: tiles.urgent }) : t("tileAttentionNone"), tone: tiles.urgent > 0 ? "text-red-700 dark:text-red-300" : undefined },
    { id: "left-upset", label: t("tileLeftUpset"), value: String(tiles.leftUpset), hint: t("tileLeftUpsetHint") },
    { id: "saved", label: t("tileSaved"), value: String(tiles.saved), hint: t("tileSavedHint"), tone: tiles.saved > 0 ? "text-emerald-700 dark:text-emerald-300" : undefined },
    { id: "complaint", label: t("tileComplaint"), value: String(tiles.complaintIntent), hint: t("tileComplaintHint") },
    { id: "conduct", label: t("tileConduct"), value: String(tiles.operatorConduct), hint: t("tileConductHint") },
  ]

  return (
    <div data-testid="quality-board">
      <p className="text-lg mb-4" data-testid="quality-sentence">
        {t("sentenceAnalysed", { readable: tiles.readable, analysed: tiles.analysed })}{" "}
        {!nothingYet && (
          <>
            <strong>{t("sentenceAttention", { count: tiles.attention })}</strong>
            {tiles.urgent > 0 && <span className="text-red-700 dark:text-red-300"> {t("sentenceUrgent", { count: tiles.urgent })}</span>}
          </>
        )}
      </p>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 mb-5">
        {tileList.map((tile) => (
          <MotionCard key={tile.id} surface="card" className="p-3" data-testid={`quality-tile-${tile.id}`}>
            <p className="text-xs text-muted-foreground">{tile.label}</p>
            <p className={`text-2xl font-bold mt-0.5 tabular-nums ${tile.tone ?? ""}`}>{tile.value}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{tile.hint}</p>
          </MotionCard>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] gap-5 items-start">
        <div className="min-w-0">
          <div className="flex gap-2 flex-wrap mb-3">
            {FILTERS.map((option) => (
              <Button key={option} size="sm" variant={filter === option ? "selected" : "outline"} data-crm-filter="" aria-pressed={filter === option} onClick={() => setFilter(option)}>
                {t(FILTER_KEYS[option])}
              </Button>
            ))}
            {loading && <Loader2 className="w-4 h-4 animate-spin self-center text-muted-foreground" />}
          </div>

          {board.calls.length === 0 ? (
            <MotionCard surface="card" className="p-10 text-center" data-testid="quality-empty">
              <ShieldCheck className="w-10 h-10 mx-auto mb-3 text-muted-foreground opacity-60" />
              <p className="font-medium">{nothingYet ? t("emptyNoAnalysisTitle") : t("emptyAttentionTitle")}</p>
              <p className="text-sm text-muted-foreground mt-1 max-w-xl mx-auto">{nothingYet ? t("emptyNoAnalysisDesc") : t("emptyAttentionDesc")}</p>
            </MotionCard>
          ) : (
            <div className="space-y-3">
              {board.calls.map((call) => {
                const main = call.signals.find((signal) => signal.id === mains[call.id]) ?? mainSignal(call, filter)
                if (!main) return null
                const others = call.signals.filter((signal) => signal.id !== main.id && signal.status !== "dismissed")
                const tone = SEVERITY_TONE[main.status === "open" || !ATTENTION_SEVERITIES.includes(main.severity) ? main.severity : "info"]
                return (
                  <MotionCard key={call.id} surface="card" className={`p-4 border-l-4 ${tone.edge}`} data-testid={`quality-call-${call.id}`}>
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap text-xs">
                          <span className={`px-2 py-0.5 rounded font-semibold tracking-wide ${tone.badge}`}>{severityText(t, main.severity)}</span>
                          {call.moodStart !== null && call.moodEnd !== null && (
                            <span className="inline-flex items-center gap-1 text-muted-foreground" data-testid="quality-mood">
                              <span className={MOOD_TONE[call.moodStart]}>{moodText(t, call.moodStart)}</span>
                              <ArrowRight className="w-3 h-3" />
                              <span className={`font-medium ${MOOD_TONE[call.moodEnd]}`}>{moodText(t, call.moodEnd)}</span>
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
                        {main.quote && (
                          <blockquote className="mt-2 text-sm border-l-2 border-border pl-3">
                            <span className="text-xs text-muted-foreground">
                              {main.speaker ? speakerText(t, main.speaker, call.callMode) : ""}
                              {main.turnIndex !== null ? ` · ${t("turnNo", { n: main.turnIndex + 1 })}` : ""}
                            </span>
                            <span className="block">«{main.quote}»</span>
                          </blockquote>
                        )}
                        {others.length > 0 && (
                          <div className="mt-2 flex gap-1.5 flex-wrap">
                            {others.map((signal) => (
                              <span key={signal.id} className={`px-2 py-0.5 rounded text-xs ${SEVERITY_TONE[signal.severity].badge}`}>{signalShort(t, signal.kind)}</span>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-col items-end gap-2 shrink-0">
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/voip/insights/${call.id}`}>{t("openCall")}</Link>
                        </Button>
                        <SignalReview signalId={main.id} status={main.status} mayReview={board.mayReview} onDecided={decided} />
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
            <h3 className="text-sm font-semibold">{t("trustTitle")}</h3>
            <p className="text-xs text-muted-foreground mt-0.5 mb-3">{t("trustSub")}</p>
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
                      <div className="h-1.5 rounded bg-muted mt-1 overflow-hidden">
                        <div className={row.share >= 60 ? "h-full bg-emerald-500" : "h-full bg-amber-500"} style={{ width: `${row.share}%` }} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </MotionCard>}

          <MotionCard surface="card" className="p-4" data-testid="quality-rules">
            <h3 className="text-sm font-semibold mb-2">{t("rulesTitle")}</h3>
            <ul className="space-y-2 text-xs text-muted-foreground list-disc pl-4">
              <li>{t("rule1")}</li>
              <li>{t("rule2")}</li>
              <li>{t("rule3")}</li>
              <li>{t("rule4")}</li>
              <li>{t("rule5")}</li>
            </ul>
            <p className="text-xs mt-3 pt-3 border-t border-border">{t("scopeNote")}</p>
          </MotionCard>
        </aside>
      </div>
    </div>
  )
}
