"use client"

/**
 * «Bütün zənglər» — every analysed call of the period with its summary, topics and what was promised.
 * This is what the page showed before the queue of signals; the tiles and panels that never held a number
 * (competitors, coaching patterns) are gone. Reads GET /api/v1/conversation-insights.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { AlertCircle, AlertTriangle, ArrowDownLeft, ArrowUpRight, Brain, CheckSquare, ChevronDown, Frown, Laugh, Loader2, Meh, Smile, TrendingDown } from "lucide-react"
import { MotionCard } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import { formatDateTime } from "@/lib/format-date"
import { durationText } from "./words"

type Sentiment = "very_positive" | "positive" | "neutral" | "negative" | "very_negative"

interface Call {
  id: string
  direction: string
  fromNumber: string
  toNumber: string
  durationSeconds: number | null
  contactName: string | null
  insightsAt: string | null
  createdAt: string
  insight: {
    sentiment: Sentiment
    summary: string
    topics: string[]
    actionItemCount: number
    actionItems: Array<{ text: string; owner: string | null; dueDateHint: string | null }>
  } | null
}

interface Response {
  calls: Call[]
  truncated: boolean
  fetchCap: number
}

const DATE_LOCALE: Record<string, string> = { az: "az-AZ", ru: "ru-RU", en: "en-GB" }
const SENTIMENT_KEYS: Record<Sentiment, string> = {
  very_positive: "sentimentVeryPositive", positive: "sentimentPositive", neutral: "sentimentNeutral", negative: "sentimentNegative", very_negative: "sentimentVeryNegative",
}

function SentimentIcon({ sentiment, label }: { sentiment: Sentiment; label: string }) {
  const shared = { className: "w-5 h-5 shrink-0", "aria-label": label } as const
  if (sentiment === "very_positive") return <Laugh {...shared} className={`${shared.className} text-green-600`} />
  if (sentiment === "positive") return <Smile {...shared} className={`${shared.className} text-emerald-600`} />
  if (sentiment === "neutral") return <Meh {...shared} className={`${shared.className} text-slate-500`} />
  if (sentiment === "negative") return <Frown {...shared} className={`${shared.className} text-amber-600`} />
  return <TrendingDown {...shared} className={`${shared.className} text-red-600`} />
}

export function AllCalls({ days }: { days: number }) {
  const t = useTranslations("slice2.conversationInsights")
  const tq = useTranslations("slice2.callQuality")
  const locale = useLocale()
  const [data, setData] = useState<Response | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const reads = useRef(0)

  const load = useCallback(async (period: number) => {
    const read = ++reads.current
    setLoading(true)
    try {
      const res = await fetch(`/api/v1/conversation-insights?days=${period}`, { cache: "no-store" })
      const json = await res.json().catch(() => null)
      if (read !== reads.current) return
      if (!res.ok || !json) throw new Error(String(res.status))
      setData(json as Response)
      setFailed(false)
    } catch {
      if (read === reads.current) setFailed(true)
    } finally {
      if (read === reads.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load(days)
  }, [load, days])

  if (failed) {
    return (
      <MotionCard surface="card" className="p-4 flex items-start gap-2 text-sm">
        <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
        <div>
          <p>{tq("loadFailed")}</p>
          <Button size="sm" variant="outline" className="mt-2" onClick={() => void load(days)}>{tq("retry")}</Button>
        </div>
      </MotionCard>
    )
  }
  if (!data || loading) {
    return (
      <MotionCard surface="card" className="p-12 text-center text-muted-foreground">
        <Loader2 className="w-6 h-6 animate-spin inline mr-2" />
        {tq("loading")}
      </MotionCard>
    )
  }
  if (data.calls.length === 0) {
    return (
      <MotionCard surface="card" className="p-12 text-center text-muted-foreground" data-testid="all-calls-empty">
        <Brain className="w-12 h-12 mx-auto mb-3 opacity-50" />
        <p className="font-medium">{t("emptyTitle")}</p>
        <p className="text-sm mt-1">{t("emptyDesc")}</p>
      </MotionCard>
    )
  }

  return (
    <div data-testid="all-calls">
      {data.truncated && (
        <MotionCard surface="card" className="mb-3 p-3 flex items-start gap-2 text-sm">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          {t("truncatedBanner", { count: data.fetchCap })}
        </MotionCard>
      )}
      <div className="space-y-3">
        {data.calls.map((call) => {
          const open = expanded === call.id
          const more = Boolean(call.insight && (call.insight.topics.length > 0 || call.insight.actionItems.length > 0))
          return (
            <MotionCard key={call.id} surface="card" className="p-4" data-testid={`all-call-${call.id}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  {call.direction === "outbound" ? <ArrowUpRight className="w-4 h-4 text-blue-600 shrink-0 mt-1" /> : <ArrowDownLeft className="w-4 h-4 text-green-600 shrink-0 mt-1" />}
                  <div className="min-w-0 flex-1">
                    <Link href={`/voip/insights/${call.id}`} className="font-medium hover:underline">
                      {call.contactName ?? (call.direction === "outbound" ? call.toNumber : call.fromNumber)}
                    </Link>
                    {call.insight && <p className="text-sm text-muted-foreground line-clamp-2">{call.insight.summary}</p>}
                    <p className="text-xs text-muted-foreground mt-1 flex gap-2 flex-wrap">
                      <span>{durationText(tq, call.durationSeconds)}</span>
                      <span>·</span>
                      <span>{formatDateTime(call.createdAt, DATE_LOCALE[locale] ?? locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                      {call.insight && call.insight.actionItemCount > 0 && (
                        <>
                          <span>·</span>
                          <span>{t("actionItems", { count: call.insight.actionItemCount })}</span>
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {call.insight && <SentimentIcon sentiment={call.insight.sentiment} label={t(SENTIMENT_KEYS[call.insight.sentiment])} />}
                  {more && (
                    <Button size="icon" variant="ghost" aria-expanded={open} aria-label={tq("showDetails")} onClick={() => setExpanded(open ? null : call.id)}>
                      <ChevronDown className={open ? "rotate-180 transition-transform" : "transition-transform"} />
                    </Button>
                  )}
                </div>
              </div>
              {open && call.insight && (
                <div className="mt-3 pt-3 border-t border-border space-y-3 text-sm">
                  {call.insight.topics.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground mb-1">{t("topics")}</p>
                      <div className="flex flex-wrap gap-1">
                        {call.insight.topics.map((topic, index) => <span key={`${topic}-${index}`} className="px-2 py-0.5 rounded text-xs bg-muted">{topic}</span>)}
                      </div>
                    </div>
                  )}
                  {call.insight.actionItems.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground mb-1">{t("actionItemsHeader")}</p>
                      <ul className="space-y-1">
                        {call.insight.actionItems.map((item, index) => (
                          <li key={index} className="flex items-start gap-2">
                            <CheckSquare className="w-3 h-3 mt-1 text-muted-foreground shrink-0" />
                            <span>
                              {item.text}
                              {item.owner && <span className="text-muted-foreground"> · {item.owner === "agent" ? t("ownerAgent") : item.owner === "customer" ? t("ownerCustomer") : item.owner}</span>}
                              {item.dueDateHint && <span className="text-muted-foreground"> — {item.dueDateHint}</span>}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </MotionCard>
          )
        })}
      </div>
    </div>
  )
}
