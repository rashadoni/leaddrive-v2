"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { CalendarDays } from "lucide-react"
import { Hint } from "@/components/hint"
import { formatTime } from "@/lib/format-date"
import { agentTodaySummary, type AgentTodaySummary } from "@/lib/mtm/agent-today"

/**
 * «Bu gün» and «Bu həftə» on the agent card: when the day started, the plan, the visits and when the phone was
 * last heard from — what a manager opens the card for (audit 2026-12-28). It reads the same week the Panel shows
 * for one employee; a card the week does not answer for (no field scope, an error) simply has no block.
 */
export function MtmAgentTodayCard({ agentId }: { agentId: string }) {
  const t = useTranslations("mtmAgentSection.today")
  const locale = useLocale()
  const [summary, setSummary] = useState<AgentTodaySummary | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setSummary(null)
    void fetch(`/api/v1/mtm/week?agentId=${encodeURIComponent(agentId)}&days=7`, { headers: { Accept: "application/json" }, signal: controller.signal })
      .then((response) => response.json())
      .then((body) => { if (!controller.signal.aborted) setSummary(agentTodaySummary(body)) })
      .catch(() => { /* No block: the card's own figures stay. */ })
    return () => controller.abort()
  }, [agentId])

  if (!summary) return null
  const { today, week, lastPosition } = summary
  const time = (value: string | null) => (value ? formatTime(value, locale) : "")
  const dayLine = !today ? null
    : today.state === "ACTIVE" ? t("dayActive", { time: time(today.startedAt) })
      : today.state === "PAUSED" ? t("dayPaused", { time: time(today.startedAt) })
        : today.state === "CLOSED" ? t("dayClosed", { from: time(today.startedAt), to: time(today.completedAt) })
          : t("dayNotStarted")
  const minutesAgo = lastPosition ? Math.max(0, Math.floor((Date.now() - new Date(lastPosition.recordedAt).getTime()) / 60000)) : null
  const signal = minutesAgo === null ? t("noSignal")
    : minutesAgo < 60 ? t("signalMinutes", { count: minutesAgo })
      : minutesAgo < 24 * 60 ? t("signalHours", { count: Math.floor(minutesAgo / 60) })
        : t("signalDays", { count: Math.floor(minutesAgo / 1440) })
  const figure = (label: string, value: string, hint: string, testId: string, tone = "") => (
    <Hint text={hint}><div tabIndex={0} className="min-w-0" data-testid={testId}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`mt-0.5 text-base font-semibold tabular-nums ${tone}`}>{value}</dd>
    </div></Hint>
  )
  const planShort = today !== null && today.plannedStops > 0 && today.actualStops < today.plannedStops

  return (
    <section className="rounded-xl border border-border bg-card p-4" data-testid="mtm-agent-today" aria-label={t("title")}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">{t("title")}</h2>
        {dayLine ? <p className={`text-sm ${today?.state === "ACTIVE" ? "text-emerald-700 dark:text-emerald-300" : today?.state === "PAUSED" ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`} data-testid="mtm-agent-today-day">{dayLine}</p> : null}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        {figure(t("plan"), today && today.plannedStops > 0 ? `${today.actualStops}/${today.plannedStops}` : t("noPlan"), t("hint.plan"), "mtm-agent-today-plan", planShort ? "text-amber-700 dark:text-amber-300" : "")}
        {figure(t("visits"), String(today?.visits ?? 0) + (today && today.unplannedVisits > 0 ? ` · ${t("unplanned", { count: today.unplannedVisits })}` : ""), t("hint.visits"), "mtm-agent-today-visits")}
        {figure(t("week"), `${week.visits}`, t("hint.week", { planned: week.plannedStops, actual: week.actualStops, days: week.workedDays }), "mtm-agent-today-week")}
        {figure(t("signal"), signal, t("hint.signal"), "mtm-agent-today-signal", minutesAgo !== null && minutesAgo > 60 && today?.state === "ACTIVE" ? "text-amber-700 dark:text-amber-300" : "")}
      </dl>
      <Link href={`/mtm?weekAgentId=${encodeURIComponent(agentId)}`} className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary hover:underline" data-testid="mtm-agent-today-open-week">
        <CalendarDays className="h-4 w-4" aria-hidden="true" />{t("openWeek")}
      </Link>
    </section>
  )
}
