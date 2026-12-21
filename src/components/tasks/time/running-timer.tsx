"use client"

/**
 * The strip with one's running timer above «Mənim işlərim» and every board
 * (owner, 2026-12-13): until now it ticked only inside its own open card and
 * was left running overnight. Past ten hours it says so and asks how long the
 * work really took, instead of writing the night down as work.
 */

import { useCallback, useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { FORGOTTEN_TIMER_MINUTES, parseDuration } from "@/lib/tasks/time-entries"
import { TIME_CHANGED_EVENT, announceTimeChanged } from "@/lib/tasks/time-changed"
import { useDuration } from "@/components/tasks/time/use-duration"

interface Running { id: string; startedAt: string; task: { id: string; title: string } }
const two = (n: number) => String(n).padStart(2, "0")

export function RunningTimer({ onOpenTask, className = "" }: { onOpenTask?: (taskId: string) => void; className?: string }) {
  const t = useTranslations("taskTime")
  const { duration } = useDuration()
  const [running, setRunning] = useState<Running | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [really, setReally] = useState("")
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const json = await fetch("/api/v1/tasks/time/running", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    if (json?.data) setRunning(json.data.running ?? null)
  }, [])
  useEffect(() => {
    void load()
    const again = () => { void load() }
    window.addEventListener(TIME_CHANGED_EVENT, again)
    window.addEventListener("focus", again)
    return () => { window.removeEventListener(TIME_CHANGED_EVENT, again); window.removeEventListener("focus", again) }
  }, [load])
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(tick)
  }, [running])

  if (!running) return null
  const seconds = Math.max(0, Math.floor((now - Date.parse(running.startedAt)) / 1000))
  const forgotten = seconds >= FORGOTTEN_TIMER_MINUTES * 60
  const minutes = parseDuration(really)

  const stop = async () => {
    if (busy || (forgotten && !minutes)) return
    setBusy(true)
    setFailed(false)
    const res = await fetch("/api/v1/tasks/time/running", {
      method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include",
      body: JSON.stringify({ action: "stop", entryId: running.id, ...(forgotten ? { minutes } : {}) }),
    }).catch(() => null)
    setBusy(false)
    if (!res?.ok) { setFailed(true); return }
    setReally("")
    setRunning((await res.json()).data.running ?? null)
    announceTimeChanged()
  }

  return (
    <div data-testid="running-timer" data-crm-color-role="status" className={`flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-lg border border-orange-200 bg-orange-50 px-3 py-1.5 text-[13px] text-gray-900 dark:border-orange-900 dark:bg-orange-950/40 dark:text-gray-100 ${className}`}>
      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-orange-600 ring-4 ring-orange-600/20" />
      <span className="min-w-0 max-sm:basis-[calc(100%-1.5rem)]">
        {t("timerRuns")}{" "}
        {onOpenTask
          ? <button type="button" className="text-left font-semibold hover:underline" onClick={() => onOpenTask(running.task.id)}>{running.task.title}</button>
          : <b className="font-semibold">{running.task.title}</b>}
      </span>
      <span className="font-semibold tabular-nums" data-testid="running-timer-clock">{two(Math.floor(seconds / 3600))}:{two(Math.floor((seconds % 3600) / 60))}:{two(seconds % 60)}</span>
      <form className="flex flex-wrap items-center gap-2 max-sm:ml-auto" onSubmit={(e) => { e.preventDefault(); void stop() }}>
        {forgotten && (
          <label className="flex items-center gap-1.5" data-testid="running-timer-forgotten">
            {t("forgotten")}
            <input value={really} onChange={(e) => setReally(e.target.value)} placeholder="2:30" autoComplete="off" aria-label={t("forgotten")} className="h-7 w-16 rounded-md border border-input bg-card px-2 tabular-nums" />
            {minutes ? <span className="text-muted-foreground">= {duration(minutes)}</span> : null}
          </label>
        )}
        <Button type="submit" size="sm" variant="outline" className="h-7 px-3" disabled={busy || (forgotten && !minutes)} data-testid="running-timer-stop">{t("stop")}</Button>
      </form>
      {failed && <span role="alert" className="text-destructive">{t("saveFailed")}</span>}
    </div>
  )
}
