"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { MtmAttendanceTabs } from "@/components/mtm/attendance-tabs"
import type { LeaveOverview } from "@/lib/mtm/leave-contract"
import { LEAVE_API, leaveProblem, leaveRequest } from "./leave-format"
import { LeaveQueue } from "./leave-queue"
import { LeaveCalendar } from "./leave-calendar"
import { LeaveBalances } from "./leave-balances"
import { LeaveOrders } from "./leave-orders"

export type LeaveTab = "calendar" | "balances" | "orders"
/** The first and last day of `months` months, starting `offset` months from `today`'s. */
export function leavePeriod(today: string, offset: number, months: number): { from: string; to: string } {
  const year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7)) - 1 + offset
  return { from: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10), to: new Date(Date.UTC(year, month + months, 0)).toISOString().slice(0, 10) }
}
const PHONE = "(max-width: 639px)"

/**
 * Personnel → Leave (owner, 2026-12-13, «Давай» on the leave mock): requests with the balance before
 * and after, the team's calendar, everyone's balance by their own work year, and leave orders.
 */
export function LeaveSection({ tab, today, canManage, focus }: { tab: LeaveTab; today: string; canManage: boolean; focus: string | null }) {
  const t = useTranslations("personnelLeave")
  const [data, setData] = useState<LeaveOverview | null>(null), [problem, setProblem] = useState<string | null>(null), [message, setMessage] = useState<string | null>(null)
  const [offset, setOffset] = useState(0), [months, setMonths] = useState<1 | 3>(3), [narrow, setNarrow] = useState<boolean | null>(null), [busy, setBusy] = useState(true)
  const request = useRef<AbortController | null>(null)
  useEffect(() => {
    const query = window.matchMedia(PHONE), read = () => setNarrow(query.matches)
    read(); query.addEventListener("change", read)
    return () => query.removeEventListener("change", read)
  }, [])
  const shownMonths = narrow ? 1 : months
  const load = useCallback(async () => {
    if (narrow === null) return
    request.current?.abort()
    const controller = new AbortController(); request.current = controller
    setBusy(true)
    try {
      const result = await leaveRequest<LeaveOverview>(`${LEAVE_API}?${new URLSearchParams(leavePeriod(today, offset, shownMonths))}`, { signal: controller.signal })
      if (controller.signal.aborted) return
      if (result.ok) { setData(result.data); setProblem(null) } else setProblem(leaveProblem(result.code))
      setBusy(false)
    } catch { /* a newer read took over, or the screen was left */ }
  }, [narrow, today, offset, shownMonths])
  useEffect(() => { void load(); return () => request.current?.abort() }, [load])
  useEffect(() => { if (!message) return; const timer = setTimeout(() => setMessage(null), 8000); return () => clearTimeout(timer) }, [message])
  const done = (text: string) => { setMessage(text); void load() }
  const waiting = data?.queue.length ?? 0
  const tabs = [{ key: "calendar", label: waiting ? `${t("tabs.calendar")} · ${waiting}` : t("tabs.calendar"), hint: t("tabHints.calendar") }, { key: "balances", label: t("tabs.balances"), hint: t("tabHints.balances") },
    ...(canManage ? [{ key: "orders", label: t("tabs.orders"), hint: t("tabHints.orders") }] : [])]
  return <div className="space-y-5" data-testid="leave-section">
    <header className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
      <div className="flex flex-wrap gap-2">{canManage ? <Button asChild variant="outline" className="min-h-10 rounded-full"><Link href="/mtm/attendance/recordings" prefetch={false}>{t("recordFor")}</Link></Button> : null}
        <Button asChild variant="outline" className="min-h-10 rounded-full"><a href={`${LEAVE_API}/export?year=${leavePeriod(today, offset, 1).from.slice(0, 4)}`} download>{t("excel")}</a></Button></div></header>
    <MtmAttendanceTabs base="/mtm/attendance/leave" active={tab} label={t("title")} tabs={tabs} />
    <p role="status" aria-live="polite" className={message ? "text-sm font-medium text-emerald-700 dark:text-emerald-300" : "sr-only"}>{message}</p>
    {problem ? <div className="flex flex-wrap items-center gap-3"><p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{t(problem)}</p><Button type="button" variant="outline" className="min-h-10 rounded-full" onClick={() => void load()}>{t("retry")}</Button></div> : null}
    {tab === "orders" && canManage ? <LeaveOrders onDone={done} focus={focus} /> : !data ? problem ? null : <p className="text-sm text-muted-foreground">{t("loading")}</p>
      : tab === "balances" ? <LeaveBalances data={data} onSaved={done} /> : <>
        {data.canDecide ? <LeaveQueue items={data.queue} hasMore={data.queueHasMore} onDecided={done} /> : null}
        {data.yearsWithoutHolidays.length ? <p className="text-sm text-amber-700 dark:text-amber-300" data-testid="leave-no-holidays">{t("noHolidays", { years: data.yearsWithoutHolidays.join(", ") })}{data.canManage ? <> <Link href="/mtm/attendance/settings?tab=holidays" prefetch={false} className="font-semibold underline">{t("fillHolidays")}</Link></> : null}</p> : null}
        <LeaveCalendar data={data} months={shownMonths} narrow={narrow === true} busy={busy} onMove={step => setOffset(value => value + step)} onMonths={setMonths} />
      </>}
  </div>
}
