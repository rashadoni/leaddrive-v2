"use client"

/** Where one person's percent comes from: its parts, half a year of months, and the work behind it. */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { numText } from "@/components/record-card/numbers"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { getCurrencySymbol } from "@/lib/currency"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"
import type { AgentItem, AgentItemsResult } from "@/lib/leaderboard/agent-items-types"
import type { LeaderboardGroup, LeaderboardPeriod, MetricDetail, NormalizedAgent } from "@/lib/leaderboard/types"
import { Face, moodOf, MoodTag, percent, TONE, usePartText } from "./look"

/** Already said by the percent and its parts. */
const SAID = new Set(["actualAmount", "quotaAmount", "attainmentPct", "slaAdherence", "resolutionRate", "onTimeCompletion", "onTimeDelivery", "routeCompletion", "taskCompletion", "photoApproval", "completedTasks"])
const FIRST = 6
type Month = { month: string; attainmentPct: number | null }

export function PersonSheet({ agent, group, period, onClose }: { agent: NormalizedAgent | null; group: LeaderboardGroup; period: LeaderboardPeriod; onClose: () => void }) {
  const t = useTranslations("leaderboard")
  return (
    <Sheet open={agent !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <SheetContent side="right" closeLabel={t("close")} className="w-full overflow-y-auto sm:max-w-[480px]" data-testid="arena-person">
        {agent && <Person key={`${group}:${agent.id}:${period}`} agent={agent} group={group} period={period} />}
      </SheetContent>
    </Sheet>
  )
}

function Person({ agent, group, period }: { agent: NormalizedAgent; group: LeaderboardGroup; period: LeaderboardPeriod }) {
  const t = useTranslations("leaderboard"), locale = useLocale(), amount = usePartText(group), tone = TONE[moodOf(agent)]
  const [work, setWork] = useState<AgentItemsResult | "failed" | null>(null), [months, setMonths] = useState<Month[] | null>(null), [all, setAll] = useState(false)
  useEffect(() => {
    let gone = false
    const read = <T,>(url: string) => fetch(url).then((response) => (response.ok ? (response.json() as Promise<T>) : Promise.reject(new Error(String(response.status)))))
    const who = `group=${group}&agentId=${encodeURIComponent(agent.id)}`
    read<AgentItemsResult>(`/api/v1/leaderboard/agent-items?${who}&period=${period}`).then((answer) => { if (!gone) setWork(answer) }, () => { if (!gone) setWork("failed") })
    read<{ points: Month[] }>(`/api/v1/leaderboard/history?${who}`).then((answer) => { if (!gone) setMonths(answer.points) }, () => { if (!gone) setMonths([]) })
    return () => { gone = true }
  }, [agent.id, group, period])

  const by = agent.previousPct == null ? null : Math.round(agent.attainmentPct) - Math.round(agent.previousPct)
  const plan = agent.parts.find((part) => part.key === "plan"), others = agent.metrics.filter((metric) => !SAID.has(metric.key))
  const measured = months?.filter((one) => one.attainmentPct !== null) ?? []
  const value = (metric: MetricDetail) => metric.format === "percent" ? percent(metric.value) : metric.format === "minutes" ? duration(metric.value) : metric.format === "days" ? t("units.days", { count: numText(metric.value, locale, 1) }) : numText(metric.value, locale, 1)
  const duration = (minutes: number) => minutes < 90 ? t("units.minutes", { count: Math.round(minutes) }) : t("units.hours", { count: numText(minutes / 60, locale, 1) })
  const items = work && work !== "failed" ? work.items : []
  return (
    <>
      <div className="flex items-center gap-3.5 pr-10">
        <Face name={agent.name} src={agent.avatar} size={58} />
        <div className="min-w-0"><SheetTitle className="break-words text-xl font-bold leading-tight">{agent.name}</SheetTitle><MoodTag agent={agent} className="mt-1" /></div>
      </div>
      <p className="mt-5 text-5xl font-extrabold leading-none tracking-tight tabular-nums">{percent(agent.attainmentPct)}</p>
      <SheetDescription className="mt-1.5 text-sm">{[Math.round(agent.attainmentPct) > 0 ? t("placeOf", { n: agent.rank }) : null, by === null ? null : by === 0 ? t("same") : t(by > 0 ? "more" : "less_", { by: Math.abs(by), period })].filter(Boolean).join(" · ")}</SheetDescription>

      <h3 className="mb-2 mt-6 font-bold">{t("from")}</h3>
      {agent.parts.map((part) => (
        <div key={part.key} data-part={part.key} className="mb-3">
          <div className="flex justify-between gap-3 font-semibold"><span>{t(`parts.${part.key}`)}</span><span className="tabular-nums">{part.pct === null ? "—" : percent(part.pct)}</span></div>
          {part.pct !== null && <div className="my-1.5 h-2.5 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", tone.bar)} style={{ width: `${Math.min(part.pct, 100)}%` }} /></div>}
          <p className="text-[13px] text-muted-foreground">{part.pct === null ? t("notAsked") : amount(part, agent.currency)}</p>
        </div>
      ))}
      {plan && plan.done < plan.total && <p className="rounded-xl bg-orange-50 px-3.5 py-2.5 text-sm text-orange-950 dark:bg-orange-950/40 dark:text-orange-100">{t("leftToPlan")}: <b className="whitespace-nowrap">{numText(plan.total - plan.done, locale)} {getCurrencySymbol(agent.currency)}</b></p>}

      {others.length > 0 && (
        <dl className="mt-4 grid grid-cols-2 gap-2">
          {others.map((metric) => <div key={metric.key} className="rounded-xl bg-muted/50 px-3 py-2"><dt className="text-[13px] leading-tight text-muted-foreground">{t(`metrics.${metric.key}`)}</dt><dd className="mt-0.5 font-bold tabular-nums">{value(metric)}</dd></div>)}
        </dl>
      )}

      {/* One month is not a history. */}
      {months === null ? <div className="mt-6 h-28 animate-pulse rounded-xl bg-muted/50 motion-reduce:animate-none" /> : measured.length > 1 && (
        <>
          <h3 className="mb-2 mt-6 font-bold">{t("halfYear")}</h3>
          <div className="flex h-32 items-end gap-2" data-testid="half-year">
            {months.map((one, index) => (
              <div key={one.month} className="min-w-0 flex-1 text-center text-[13px] text-muted-foreground">
                <b className="block text-foreground">{one.attainmentPct === null ? "—" : percent(one.attainmentPct)}</b>
                <span className={cn("my-1 block rounded-md", index === months.length - 1 ? "bg-[#c2410c]" : "bg-orange-200 dark:bg-orange-900")} style={{ height: one.attainmentPct === null ? 2 : 6 + Math.min(one.attainmentPct, 130) * 0.5 }} />
                {formatDate(`${one.month}-01T12:00:00Z`, locale, { month: "short" })}
              </div>
            ))}
          </div>
        </>
      )}

      <h3 className="mb-1 mt-6 font-bold">{t(`items.${group}`)}</h3>
      {work === null ? <div className="h-24 animate-pulse rounded-xl bg-muted/50 motion-reduce:animate-none" /> : work === "failed" ? <p className="py-2 text-sm text-muted-foreground">{t("items.failed")}</p> : items.length === 0 ? <p className="py-2 text-sm text-muted-foreground">{t("items.empty")}</p> : (
        <ul>{(all ? items : items.slice(0, FIRST)).map((item) => <li key={item.id} className="border-t border-border"><Item item={item} locale={locale} /></li>)}</ul>
      )}
      {items.length > FIRST && !all && <Button variant="outline" className="mt-3 min-h-11" onClick={() => setAll(true)}>{t("showAll", { count: `${items.length}${work && work !== "failed" && work.capped ? "+" : ""}` })}</Button>}
    </>
  )
}

function Item({ item, locale }: { item: AgentItem; locale: string }) {
  const t = useTranslations("leaderboard")
  const body = (
    <>
      <span className="min-w-0"><span className="block break-words">{item.title}</span><span className="text-[13px] text-muted-foreground">{item.open ? t("items.due", { date: formatDate(item.date, locale, { day: "numeric", month: "long" }) }) : formatDate(item.date, locale, { day: "numeric", month: "long" })}</span></span>
      <b className={cn("shrink-0 whitespace-nowrap text-sm", item.onTime === true ? "text-emerald-700 dark:text-emerald-400" : item.onTime === false ? "text-red-700 dark:text-red-400" : "")}>
        {item.value !== undefined ? `${numText(item.value, locale)} ${getCurrencySymbol(item.currency)}` : item.open ? t("items.open") : item.onTime === true ? t("items.onTime") : item.onTime === false ? t("items.late") : ""}
      </b>
    </>
  )
  const row = "flex min-h-11 items-center justify-between gap-3 py-2.5"
  return item.href ? <Link href={item.href} className={cn(row, "hover:underline")}>{body}</Link> : <div className={row}>{body}</div>
}
