"use client"

/**
 * «Mənim işlərim → Vaxtım»: one's own week, tasks down and days across
 * (owner, 2026-12-13, the mockup in docs/module-plans/task-timesheets.md). An
 * amount is typed right into its cell; a day with several entries, or a timer
 * still running, opens the task, where each entry stands on its own. On a
 * phone the same week reads day by day, today first.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { AlertCircle, ChevronLeft, ChevronRight, Loader2, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { LogTimeForm, type TimeDraft } from "@/components/tasks/time/log-time-form"
import { useDuration } from "@/components/tasks/time/use-duration"
import { TIME_CHANGED_EVENT, announceTimeChanged } from "@/lib/tasks/time-changed"
import { addDays, clockText, parseDuration } from "@/lib/tasks/time-entries"

interface WeekEntry { id: string; taskId: string; day: string; minutes: number; note: string | null; source: string }
interface WeekTask { id: string; title: string; board: { name: string; color: string | null } | null; overMinutes: number }
interface Week {
  today: string
  from: string
  to: string
  previousMinutes: number
  running: { taskId: string; title: string; startedAt: string; day: string } | null
  entries: WeekEntry[]
  tasks: WeekTask[]
}
const sum = (entries: readonly WeekEntry[]) => entries.reduce((total, entry) => total + entry.minutes, 0)

export function MyTimeWeek({ openTasks, onOpenTask }: {
  /** One's open tasks — what time may be written for with «+ Tapşırıq əlavə et». */
  openTasks: readonly { id: string; label: string }[]
  onOpenTask: (taskId: string) => void
}) {
  const t = useTranslations("taskTime")
  const tWork = useTranslations("myWork")
  const { duration, day: dayText } = useDuration()
  const [anchor, setAnchor] = useState<string | null>(null)
  const [week, setWeek] = useState<Week | null>(null)
  const [failed, setFailed] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [cell, setCell] = useState<{ taskId: string; day: string; text: string } | null>(null)
  const [adding, setAdding] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  // Only the newest read is shown: weeks are flicked through faster than they arrive.
  const reads = useRef(0)
  const load = useCallback(async () => {
    const seq = (reads.current += 1)
    const json = await fetch(`/api/v1/tasks/time/mine${anchor ? `?day=${anchor}` : ""}`, { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    if (seq !== reads.current) return
    setFailed(!json?.data)
    if (json?.data) { setWeek(json.data as Week); setNow(Date.now()) }
  }, [anchor])
  useEffect(() => {
    void load()
    const again = () => { void load() }
    window.addEventListener(TIME_CHANGED_EVENT, again)
    return () => window.removeEventListener(TIME_CHANGED_EVENT, again)
  }, [load])
  useEffect(() => {
    if (!week?.running) return
    const tick = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(tick)
  }, [week?.running])

  const days = useMemo(() => (week ? Array.from({ length: 7 }, (_, i) => addDays(week.from, i)) : []), [week])
  const save = async (taskId: string, method: "POST" | "PATCH" | "DELETE", body?: Record<string, unknown>, query = ""): Promise<string | null> => {
    const res = await fetch(`/api/v1/tasks/${encodeURIComponent(taskId)}/time${query}`, {
      method, credentials: "include", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    }).catch(() => null)
    const json = await res?.json().catch(() => null)
    if (!res?.ok) return json?.code === "DAY_AHEAD" ? t("dayAhead") : t("saveFailed")
    announceTimeChanged()
    return null
  }

  if (failed && !week) {
    return (
      <p className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300" role="alert">
        <AlertCircle className="h-4 w-4" aria-hidden="true" /> {t("loadFailed")}
        <button type="button" className="ml-auto font-medium underline" onClick={() => void load()}>{tWork("retry")}</button>
      </p>
    )
  }
  if (!week) return <p className="py-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /></p>

  const running = week.running && week.running.day >= week.from && week.running.day <= week.to ? week.running : null
  const runningMinutes = running ? Math.max(0, Math.floor((now - Date.parse(running.startedAt)) / 60_000)) : 0
  const live = (taskId: string | null, day: string | null) => (running && (!taskId || running.taskId === taskId) && (!day || running.day === day) ? runningMinutes : 0)
  const entriesAt = (taskId: string, day: string) => week.entries.filter((entry) => entry.taskId === taskId && entry.day === day)
  const dayMinutes = (day: string) => sum(week.entries.filter((entry) => entry.day === day)) + live(null, day)
  const weekMinutes = sum(week.entries) + live(null, null)
  const over = week.tasks.filter((task) => task.overMinutes > 0)
  const thisWeek = week.today >= week.from && week.today <= week.to
  const title = new Map(week.tasks.map((task) => [task.id, task]))
  const choices = [
    ...openTasks,
    ...week.tasks.filter((task) => !openTasks.some((open) => open.id === task.id)).map((task) => ({ id: task.id, label: task.board ? `${task.title} — ${task.board.name}` : task.title })),
  ]

  const openCell = (taskId: string, day: string) => {
    const here = entriesAt(taskId, day)
    setRefusal(null)
    if (here.length > 1 || live(taskId, day) > 0) onOpenTask(taskId)
    else setCell({ taskId, day, text: here[0] ? clockText(here[0].minutes) : "" })
  }
  const saveCell = async () => {
    if (!cell) return
    const { taskId, day, text } = cell
    const entry = entriesAt(taskId, day)[0]
    const minutes = parseDuration(text)
    setCell(null)
    if (text.trim() === "" || (entry && minutes === entry.minutes)) return
    if (minutes === null) { setRefusal(t("amountWrong")); return }
    // «0» takes the day's entry away; on an empty day it is nothing to write.
    if (minutes === 0 && !entry) return
    const refused = entry
      ? minutes === 0 ? await save(taskId, "DELETE", undefined, `?entryId=${encodeURIComponent(entry.id)}`) : await save(taskId, "PATCH", { entryId: entry.id, minutes })
      : await save(taskId, "POST", { action: "log", minutes, day })
    setRefusal(refused)
  }
  const add = async ({ taskId, minutes, day, note }: TimeDraft) => {
    const refused = await save(taskId!, "POST", { action: "log", minutes, day, note })
    if (!refused) { setAdding(false); if (day < week.from || day > week.to) setAnchor(day) }
    return refused
  }

  const addForm = <LogTimeForm title={t("write")} today={week.today} tasks={choices} onCancel={() => setAdding(false)} onSubmit={add} />
  const tiles = [
    { label: t("today"), value: duration(dayMinutes(week.today)), hint: running?.day === week.today ? t("withTimer") : "", show: thisWeek },
    { label: thisWeek ? t("thisWeek") : t("inWeek"), value: duration(weekMinutes), hint: t("weekBefore", { time: duration(week.previousMinutes) }), show: true },
    { label: t("tasks"), value: String(week.tasks.length), hint: t("tasksHint"), show: true },
    { label: t("overEstimate"), value: String(over.length), hint: over.slice(0, 2).map((task) => task.title).join(", "), show: true },
  ].filter((tile) => tile.show)

  return (
    <div className="space-y-3.5 pb-16" data-testid="my-time-week">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="icon" variant="outline" aria-label={t("previousWeek")} data-testid="time-week-previous" onClick={() => { setCell(null); setAnchor(addDays(week.from, -7)) }}><ChevronLeft /></Button>
        <Button type="button" size="icon" variant="outline" aria-label={t("nextWeek")} disabled={week.to >= week.today} data-testid="time-week-next" onClick={() => { setCell(null); setAnchor(addDays(week.from, 7)) }}><ChevronRight /></Button>
        <span className="px-1 font-semibold" data-testid="time-week-range">{dayText(week.from)} – {dayText(week.to, { day: "numeric", month: "long", year: "numeric" })}</span>
        {!thisWeek && <Button type="button" size="sm" variant="outline" onClick={() => setAnchor(null)}>{t("thisWeek")}</Button>}
      </div>

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-xl border bg-card px-4 py-3">
            <p className="text-[13px] text-muted-foreground">{tile.label}</p>
            <p className="whitespace-nowrap text-lg font-semibold tabular-nums tracking-tight sm:text-xl">{tile.value}</p>
            <p className="truncate text-xs text-muted-foreground" title={tile.hint}>{tile.hint || " "}</p>
          </div>
        ))}
      </div>

      {refusal && <p className="text-sm text-destructive" role="alert">{refusal}</p>}

      {/* Laptop: the grid */}
      <div className="hidden overflow-hidden rounded-xl border bg-card md:block">
        <table className="w-full border-collapse text-sm tabular-nums" data-testid="time-week-grid">
          <thead>
            <tr className="text-[13px] text-muted-foreground">
              <th className="px-4 py-2.5 text-left font-medium">{t("task")}</th>
              {days.map((day) => (
                <th key={day} className={`w-[4.75rem] px-1 py-2.5 text-center font-medium ${day === week.today ? "bg-muted/60" : ""}`}>
                  {dayText(day, { weekday: "short" })}
                  <b className={`block text-[15px] font-semibold ${day === week.today ? "text-orange-700 dark:text-orange-400" : "text-foreground"}`}>{Number(day.slice(8))}</b>
                </th>
              ))}
              <th className="w-20 px-4 py-2.5 text-right font-medium">{t("total")}</th>
            </tr>
          </thead>
          <tbody>
            {week.tasks.map((task) => (
              <tr key={task.id} className="border-t" data-testid="time-week-row" data-task-id={task.id}>
                <td className="max-w-0 px-4 py-2">
                  <button type="button" className="block max-w-full truncate text-left font-medium hover:underline" onClick={() => onOpenTask(task.id)} title={task.title}>{task.title}</button>
                  <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                    {task.board && <><span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: task.board.color ?? "#94A3B8" }} /><span className="truncate">{task.board.name}</span></>}
                    {task.overMinutes > 0 && <span className="shrink-0 text-red-700 dark:text-red-400">{t("overBy", { time: duration(task.overMinutes) })}</span>}
                  </p>
                </td>
                {days.map((day) => {
                  const minutes = sum(entriesAt(task.id, day)) + live(task.id, day)
                  const ticking = !!running && running.taskId === task.id && running.day === day
                  const editing = cell?.taskId === task.id && cell.day === day
                  return (
                    <td key={day} className={`h-14 px-1 text-center ${day === week.today ? "bg-muted/60" : ""}`}>
                      {editing ? (
                        <input
                          autoFocus value={cell.text} placeholder="1:30" data-testid="time-week-input" aria-label={`${task.title}, ${dayText(day)}`}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => setCell({ ...cell, text: e.target.value })}
                          onBlur={() => void saveCell()}
                          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setCell(null) }}
                          className="h-8 w-16 rounded-md border border-input bg-card text-center font-semibold outline-none ring-2 ring-ring/30"
                        />
                      ) : day > week.today ? null : (
                        <button
                          type="button" data-testid="time-week-cell" data-day={day} onClick={() => openCell(task.id, day)}
                          aria-label={`${task.title}, ${dayText(day)}: ${minutes || ticking ? duration(minutes) : t("write")}`}
                          className={`h-9 w-full rounded-md hover:bg-muted ${ticking ? "font-semibold text-orange-700 dark:text-orange-400" : minutes ? "" : "text-muted-foreground/50"}`}
                        >
                          {minutes || ticking ? clockText(minutes) : "+"}
                        </button>
                      )}
                    </td>
                  )
                })}
                <td className="px-4 text-right font-semibold">{clockText(sum(week.entries.filter((entry) => entry.taskId === task.id)) + live(task.id, null))}</td>
              </tr>
            ))}
            {week.tasks.length === 0 && <tr className="border-t"><td colSpan={9} className="px-4 py-8 text-center text-muted-foreground" data-testid="time-week-empty">{t("weekEmpty")}</td></tr>}
          </tbody>
          {week.tasks.length > 0 && (
            <tfoot>
              <tr className="border-t bg-muted/40 font-semibold">
                <td className="px-4 py-3 font-medium text-muted-foreground">{t("dayTotal")}</td>
                {days.map((day) => <td key={day} className="text-center">{dayMinutes(day) ? clockText(dayMinutes(day)) : ""}</td>)}
                <td className="px-4 text-right" data-testid="time-week-total">{clockText(weekMinutes)}</td>
              </tr>
            </tfoot>
          )}
        </table>
        <div className="border-t px-4 py-3">
          {adding ? addForm : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
              <Button type="button" size="sm" onClick={() => setAdding(true)} data-testid="time-week-add"><Plus /> {t("addTask")}</Button>
              <span>{t("cellHint")}</span>
            </div>
          )}
        </div>
      </div>

      {/* Phone: the same week day by day, the latest first */}
      <div className="space-y-3 md:hidden" data-testid="time-week-days">
        {adding ? addForm : <Button type="button" className="w-full" onClick={() => setAdding(true)}><Plus /> {t("write")}</Button>}
        {[...days].reverse().filter((day) => dayMinutes(day) > 0 || running?.day === day || day === week.today).map((day) => (
          <section key={day} className="overflow-hidden rounded-xl border bg-card">
            <h3 className="flex items-baseline justify-between gap-3 px-3.5 py-3 font-semibold">
              <span className="inline-block first-letter:uppercase">{day === week.today ? t("today") : dayText(day, { weekday: "long" })}, {dayText(day)}</span>
              <span className="text-sm tabular-nums">{duration(dayMinutes(day))}</span>
            </h3>
            {running?.day === day && (
              <button type="button" onClick={() => onOpenTask(running.taskId)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-t px-3.5 py-2.5 text-left text-sm">
                <span className="break-words">{running.title}</span><span className="font-semibold tabular-nums text-orange-700 dark:text-orange-400">{clockText(runningMinutes)}</span>
                <span className="col-span-2 text-xs text-muted-foreground">{t("timerRunsShort")}</span>
              </button>
            )}
            {week.entries.filter((entry) => entry.day === day).map((entry) => (
              <button type="button" key={entry.id} onClick={() => onOpenTask(entry.taskId)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-t px-3.5 py-2.5 text-left text-sm">
                <span className="break-words">{title.get(entry.taskId)?.title}</span><span className="font-semibold tabular-nums">{clockText(entry.minutes)}</span>
                <span className="col-span-2 text-xs text-muted-foreground">{[title.get(entry.taskId)?.board?.name, entry.note].filter(Boolean).join(" · ")}</span>
              </button>
            ))}
            {dayMinutes(day) === 0 && running?.day !== day && <p className="border-t px-3.5 py-3 text-sm text-muted-foreground">{t("dayEmpty")}</p>}
          </section>
        ))}
      </div>
    </div>
  )
}
