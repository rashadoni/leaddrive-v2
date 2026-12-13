"use client"

/**
 * «Vaxt hesabatı» — /boards/time (owner, 2026-12-13): the hours written on
 * tasks by person, board, task type or client, each row opening into its
 * tasks. Whoever the boards' «Hesabatlar» are open for sees it, on the boards
 * open to them; the server holds both rules. Period, axis and board stay in
 * the address, so the report can be linked to.
 */

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { AlertCircle, ChevronDown, ChevronRight, Clock, Download, Info, Loader2, X } from "lucide-react"
import { TaskPanel } from "@/components/tasks/task-panel/task-panel"
import { useDuration } from "@/components/tasks/time/use-duration"
import { TIME_GROUPS, clockText, isDay, type TimeGroup, type TimePeriod } from "@/lib/tasks/time-entries"
import { useTaskInAddress } from "@/lib/tasks/task-in-address"
import { cn } from "@/lib/utils"

interface Row { key: string | null; label: string | null; color: string | null; minutes: number; taskCount: number; overCount: number; tasks: { id: string; minutes: number }[] }
interface Report {
  period: { from: string; to: string }
  today: string
  groupBy: TimeGroup
  board: { id: string; name: string } | null
  mayGroupByClient: boolean
  totals: { minutes: number; tasks: number; over: { tasks: number; minutes: number }; people: { wrote: number; all: number; silent: string[] } }
  rows: Row[]
  side: { by: "person" | "board"; rows: Omit<Row, "tasks">[] }
  days: { day: string; minutes: number }[]
  tasks: Record<string, { title: string; taskKey: string | null; board: string | null; estimateMinutes: number | null; overMinutes: number }>
}
type Choice = { period: TimePeriod | "custom"; from: string; to: string; groupBy: TimeGroup; board: string | null }

const FIRST_TASKS = 5
/** One set of columns for the head, the rows, their tasks and the total. */
const COLUMNS = "sm:grid-cols-[minmax(0,1fr)_7rem_7rem_5rem_8rem_1rem]"
const SEGMENT = "inline-flex max-w-full overflow-x-auto rounded-lg bg-gray-200/70 p-0.5 dark:bg-gray-800 max-sm:w-full"
const segmentButton = (on: boolean) => cn(
  "h-8 whitespace-nowrap rounded-md px-3 text-[13px] font-medium transition-colors max-sm:flex-1 max-sm:px-1 max-sm:text-xs",
  on ? "bg-white text-gray-900 shadow-sm dark:bg-gray-950 dark:text-gray-100" : "text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100",
)

function readChoice(): Choice {
  const first: Choice = { period: "month", from: "", to: "", groupBy: "person", board: null }
  try {
    const search = new URLSearchParams(window.location.search)
    const groupBy = search.get("groupBy") as TimeGroup
    const from = search.get("from")
    const to = search.get("to")
    const custom = isDay(from) && isDay(to)
    const period = search.get("period")
    return {
      period: custom ? "custom" : period === "week" || period === "lastMonth" ? period : "month",
      from: custom ? from : "", to: custom ? to : "",
      groupBy: TIME_GROUPS.includes(groupBy) ? groupBy : "person", board: search.get("board"),
    }
  } catch { return first }
}
const queryOf = (choice: Choice) => {
  const query = new URLSearchParams(choice.period === "custom" ? { from: choice.from, to: choice.to } : { period: choice.period })
  query.set("groupBy", choice.groupBy)
  if (choice.board) query.set("board", choice.board)
  return query
}

export default function TimeReportPage() {
  const t = useTranslations("taskTime")
  const tBoard = useTranslations("board")
  const locale = useLocale()
  const { duration, day: dayText } = useDuration()
  const [choice, setChoice] = useState<Choice | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const [problem, setProblem] = useState<"closed" | "failed" | null>(null)
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set())
  const [openTaskId, setOpenTaskId] = useState<string | null>(null)
  useTaskInAddress(openTaskId, setOpenTaskId)
  useEffect(() => { setChoice(readChoice()) }, [])

  const change = (next: Partial<Choice>) => {
    if (!choice) return
    const merged = { ...choice, ...next }
    setChoice(merged)
    if (next.groupBy) { setOpen(new Set()); setWhole(new Set()) }
    try {
      const url = new URL(window.location.href)
      url.search = queryOf(merged).toString()
      window.history.replaceState(window.history.state, "", url)
    } catch { /* the report still changes */ }
  }

  // Only the newest answer is shown; a period still being typed asks for nothing.
  const reads = useRef(0)
  const load = useCallback(async () => {
    if (!choice) return
    if (choice.period === "custom" && !(isDay(choice.from) && isDay(choice.to) && choice.from <= choice.to)) return
    const seq = (reads.current += 1)
    setLoading(true)
    const res = await fetch(`/api/v1/tasks/time/report?${queryOf(choice)}`, { credentials: "include" }).catch(() => null)
    const json = await res?.json().catch(() => null)
    if (seq !== reads.current) return
    setLoading(false)
    if (res?.ok && json?.data) { setReport(json.data as Report); setProblem(null) }
    else setProblem(res?.status === 403 || res?.status === 404 ? "closed" : "failed")
  }, [choice])
  useEffect(() => { void load() }, [load])

  const none = (by: TimeGroup) => t(`none.${by}`)
  const toggle = (set: ReadonlySet<string>, key: string) => { const next = new Set(set); if (next.has(key)) next.delete(key); else next.add(key); return next }
  const keyOf = (row: { key: string | null }) => row.key ?? "-"
  const longest = Math.max(1, ...(report?.rows ?? []).map((row) => row.minutes))
  const longestSide = Math.max(1, ...(report?.side.rows ?? []).map((row) => row.minutes))
  const longestDay = Math.max(1, ...(report?.days ?? []).map((day) => day.minutes))
  const groups = TIME_GROUPS.filter((by) => by !== "client" || report?.mayGroupByClient || choice?.groupBy === "client")

  return (
    <div className="mx-auto max-w-6xl space-y-4 pb-16 sm:p-6">
      <div>
        <Link href="/boards" className="text-xs font-medium text-muted-foreground hover:underline">{tBoard("boardsTitle")}</Link>
        <h1 className="mt-0.5 flex items-center gap-2 text-2xl font-bold tracking-tight"><Clock className="h-6 w-6 text-primary" aria-hidden /> {t("report")}</h1>
      </div>

      {choice && (
        <div className="flex flex-wrap items-center gap-2.5">
          <div className={SEGMENT} role="group" aria-label={t("period")}>
            {(["week", "month", "lastMonth", "custom"] as const).map((period) => (
              <button key={period} type="button" data-crm-color-role="toggle" aria-pressed={choice.period === period} data-testid={`time-period-${period}`}
                onClick={() => change(period === "custom" ? { period, from: report?.period.from ?? "", to: report?.period.to ?? "" } : { period })}
                className={segmentButton(choice.period === period)}>{t(`periods.${period}`)}</button>
            ))}
          </div>
          {choice.period === "custom" && (
            <span className="flex items-center gap-1.5 text-sm max-sm:w-full">
              <input type="date" aria-label={t("from")} value={choice.from} max={choice.to || undefined} onChange={(e) => change({ from: e.target.value })} className="h-9 min-w-0 flex-1 rounded-md border border-input bg-card px-2" />
              –
              <input type="date" aria-label={t("to")} value={choice.to} min={choice.from || undefined} onChange={(e) => change({ to: e.target.value })} className="h-9 min-w-0 flex-1 rounded-md border border-input bg-card px-2" />
            </span>
          )}
          <div className={SEGMENT} role="group" aria-label={t("groupBy")}>
            {groups.map((by) => (
              <button key={by} type="button" data-crm-color-role="toggle" aria-pressed={choice.groupBy === by} data-testid={`time-group-${by}`}
                onClick={() => change({ groupBy: by })} className={segmentButton(choice.groupBy === by)}>{t(`groups.${by}`)}</button>
            ))}
          </div>
          {choice.board && report?.board && (
            <span className="inline-flex h-9 items-center gap-1.5 rounded-full border bg-card pl-3 pr-1.5 text-sm" data-testid="time-board">
              {report.board.name}
              <button type="button" aria-label={t("allBoards")} title={t("allBoards")} onClick={() => change({ board: null })} className="rounded-full p-1 text-muted-foreground hover:bg-muted"><X className="h-3.5 w-3.5" /></button>
            </span>
          )}
          {report && !problem && report.rows.length > 0 && (
            <a href={`/api/v1/tasks/time/report/export?${queryOf(choice)}&lang=${locale}`} download data-testid="time-export"
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border bg-card px-3 text-sm font-medium hover:bg-muted sm:ml-auto max-sm:w-full">
              <Download className="h-4 w-4" aria-hidden /> {t("export")}
            </a>
          )}
        </div>
      )}

      {problem ? (
        <div className="flex items-center gap-2 rounded-lg border px-4 py-6 text-sm" role="alert" data-testid="time-problem">
          <AlertCircle className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /> {t(problem === "closed" ? "reportClosed" : "loadFailed")}
          {problem === "failed" && <button type="button" className="ml-auto font-medium underline" onClick={() => void load()}>{t("retry")}</button>}
        </div>
      ) : !report ? (
        <p className="py-10"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden /></p>
      ) : (
        <div className={cn("space-y-3.5 transition-opacity", loading && "opacity-60")} aria-busy={loading}>
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <Tile label={t("totalTime")} value={duration(report.totals.minutes)} hint={`${dayText(report.period.from)} – ${dayText(report.period.to)}`} testId="time-total" />
            <Tile label={t("whoWrote")} value={t("whoWroteOf", { wrote: report.totals.people.wrote, all: report.totals.people.all })}
              hint={report.totals.people.silent.length > 0 ? t("wroteNothing", { names: report.totals.people.silent.join(", ") }) : t("everybodyWrote")} />
            <Tile label={t("tasks")} value={String(report.totals.tasks)} hint={t("tasksHintAll")} />
            <Tile label={t("overEstimate")} value={String(report.totals.over.tasks)} hint={report.totals.over.tasks > 0 ? t("overTotal", { time: duration(report.totals.over.minutes) }) : ""} />
          </div>

          {report.rows.length === 0 ? (
            <div className="rounded-xl border border-dashed px-6 py-12 text-center" data-testid="time-empty">
              <p className="font-medium">{t("reportEmpty")}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t("reportEmptyHint")}</p>
            </div>
          ) : (
            <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-3.5 lg:grid-cols-[minmax(0,1fr)_21rem]">
              <div className="overflow-hidden rounded-xl border bg-card" data-testid="time-rows">
                <div className={cn("hidden gap-x-3 px-4 py-2.5 text-xs font-medium text-muted-foreground sm:grid", COLUMNS)}>
                  <span>{t(`columns.${report.groupBy}`)}</span><span /><span className="text-right">{t("time")}</span><span className="text-right">{t("tasks")}</span><span className="text-right">{t("overEstimate")}</span><span />
                </div>
                {report.rows.map((row) => {
                  const key = keyOf(row)
                  const isOpen = open.has(key)
                  const shown = whole.has(key) ? row.tasks : row.tasks.slice(0, FIRST_TASKS)
                  const rest = row.tasks.slice(shown.length)
                  return (
                    <div key={key} className="border-t first:border-t-0 sm:first:border-t" data-testid="time-row" data-key={key}>
                      <button type="button" aria-expanded={isOpen} onClick={() => setOpen(toggle(open, key))}
                        className={cn("grid w-full grid-cols-[minmax(0,1fr)_auto_1rem] items-center gap-x-3 gap-y-1.5 px-4 py-3 text-left text-sm hover:bg-muted/40", COLUMNS, isOpen && "bg-muted/30")}>
                        <span className="flex min-w-0 items-center gap-2 font-medium">
                          {report.groupBy === "board" && <Dot color={row.color} />}
                          <span className="break-words">{row.label ?? none(report.groupBy)}</span>
                        </span>
                        <Bar share={row.minutes / longest} className="max-sm:order-3 max-sm:col-span-3" />
                        <span className="whitespace-nowrap text-right font-semibold tabular-nums">{duration(row.minutes)}</span>
                        <span className="text-right tabular-nums max-sm:order-4 max-sm:text-left max-sm:text-xs max-sm:text-muted-foreground">{row.taskCount}<span className="sm:hidden"> {t("tasksShort", { count: row.taskCount })}</span></span>
                        <span className={cn("text-right tabular-nums max-sm:order-5 max-sm:col-span-2 max-sm:text-xs", row.overCount ? "text-red-700 dark:text-red-400" : "text-muted-foreground max-sm:hidden")}>{row.overCount ? t("overTasks", { count: row.overCount }) : "—"}</span>
                        {isOpen ? <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden /> : <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />}
                      </button>
                      {isOpen && (
                        <ul className="bg-muted/20 pb-1" data-testid="time-row-tasks">
                          {shown.map(({ id, minutes }) => {
                            const task = report.tasks[id]
                            if (!task) return null
                            return (
                              <li key={id} className={cn("grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-t border-dashed px-4 py-2 text-[13px]", COLUMNS)}>
                                <span className="min-w-0 sm:col-span-2 sm:pl-4">
                                  <button type="button" className="break-words text-left hover:underline" onClick={() => setOpenTaskId(id)}>{task.title}</button>
                                  {task.board && report.groupBy !== "board" && <span className="text-muted-foreground"> · {task.board}</span>}
                                </span>
                                <span className="whitespace-nowrap text-right tabular-nums">{duration(minutes)}</span>
                                <span className="text-right text-muted-foreground col-span-2 max-sm:text-left">
                                  {task.estimateMinutes ? t("estimated", { time: duration(task.estimateMinutes) }) : ""}
                                  {task.overMinutes > 0 && <span className="ml-1.5 whitespace-nowrap font-medium text-red-700 dark:text-red-400">+{duration(task.overMinutes)}</span>}
                                </span>
                              </li>
                            )
                          })}
                          {rest.length > 0 && (
                            <li className="flex justify-between gap-3 border-t border-dashed px-4 py-2 text-[13px] sm:pl-8">
                              <button type="button" className="font-medium underline-offset-4 hover:underline" onClick={() => setWhole(toggle(whole, key))} data-testid="time-row-more">{t("moreTasks", { count: rest.length })}</button>
                            </li>
                          )}
                        </ul>
                      )}
                    </div>
                  )
                })}
                <div className={cn("grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-t bg-muted/40 px-4 py-3 text-sm font-semibold", COLUMNS)}><span className="sm:col-span-2">{t("total")}</span><span className="whitespace-nowrap text-right tabular-nums">{duration(report.totals.minutes)}</span></div>
              </div>

              <div className="space-y-3.5">
                <section className="rounded-xl border bg-card px-4 py-3.5">
                  <h2 className="mb-2 text-sm font-semibold">{t(report.side.by === "board" ? "byBoards" : "byPeople")}</h2>
                  {report.side.rows.slice(0, 8).map((row) => (
                    <div key={keyOf(row)} className="py-1.5 text-sm">
                      <p className="mb-1 flex items-baseline justify-between gap-3">
                        <span className="flex min-w-0 items-center gap-1.5">{report.side.by === "board" && <Dot color={row.color} />}<span className="truncate">{row.label ?? none(report.side.by)}</span></span>
                        <b className="whitespace-nowrap font-semibold tabular-nums">{duration(row.minutes)}</b>
                      </p>
                      <Bar share={row.minutes / longestSide} />
                    </div>
                  ))}
                  {report.side.rows.length > 8 && <p className="pt-1 text-xs text-muted-foreground">{t("andMore", { count: report.side.rows.length - 8 })}</p>}
                </section>
                <section className="rounded-xl border bg-card px-4 py-3.5">
                  <h2 className="text-sm font-semibold">{t("sevenDays")}</h2>
                  <p className="text-xs text-muted-foreground">{dayText(report.days[0]!.day)} – {dayText(report.days[6]!.day)}</p>
                  <div className="mt-3 grid grid-cols-7 gap-1.5 text-center text-[11px] text-muted-foreground" data-testid="time-days">
                    {report.days.map(({ day, minutes }) => (
                      <div key={day}>
                        <div className="flex h-28 flex-col justify-end">
                          <span className="mb-0.5 tabular-nums">{minutes ? clockText(minutes) : ""}</span>
                          <span data-crm-color-role="status" className={`block rounded-t ${day === report.today ? "bg-teal-600" : "bg-teal-600/30"}`} style={{ height: `${Math.round((minutes / longestDay) * 80)}%`, minHeight: 2 }} />
                        </div>
                        <span className="mt-1 block">{dayText(day, { weekday: "short" })}</span>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            </div>
          )}
          <p className="flex items-start gap-2 text-xs text-muted-foreground"><Info className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden /> {t("whoSees")}</p>
        </div>
      )}

      {openTaskId && <TaskPanel taskId={openTaskId} canEdit onClose={() => { setOpenTaskId(null); void load() }} onMutated={() => {}} onOpenTask={setOpenTaskId} />}
    </div>
  )
}

function Tile({ label, value, hint, testId }: { label: string; value: string; hint: string; testId?: string }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3">
      <p className="text-[13px] text-muted-foreground">{label}</p>
      <p className="whitespace-nowrap text-lg font-semibold tabular-nums tracking-tight sm:text-xl" data-testid={testId}>{value}</p>
      <p className="truncate text-xs text-muted-foreground" title={hint}>{hint || " "}</p>
    </div>
  )
}
function Dot({ color }: { color: string | null }) {
  return <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: color ?? "#94A3B8" }} />
}
function Bar({ share, className = "" }: { share: number; className?: string }) {
  return <span aria-hidden className={cn("block h-1.5 overflow-hidden rounded-full bg-muted", className)}><span data-crm-color-role="status" className="block h-full rounded-full bg-teal-600" style={{ width: `${Math.max(2, Math.round(share * 100))}%` }} /></span>
}
