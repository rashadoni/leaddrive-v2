/**
 * Time on tasks — the rules the card, «Vaxtım» and «Vaxt hesabatı» share with
 * the server (owner, 2026-12-13; docs/module-plans/task-timesheets.md).
 *
 * Minutes are whole. A day is the organization's calendar day, not the
 * reader's: two people in different zones must see one report. Nothing here
 * touches the database or the screen.
 */

/** A day is never longer than this, for one entry written by hand. */
export const MAX_ENTRY_MINUTES = 24 * 60
/** A timer running longer than this was forgotten: the screen asks how long it really was. */
export const FORGOTTEN_TIMER_MINUTES = 10 * 60
/** The longest period one report reads. */
export const MAX_REPORT_DAYS = 366

const UNIT_HOURS = "(?:saat|s|hours?|h|часов|часа|час|ч)"
const UNIT_MINUTES = "(?:dəqiqə|dəq|deq|d|minutes?|min|m|минут[аы]?|мин|м)"
const WITH_UNITS = new RegExp(`^(?:(\\d+(?:[.,]\\d+)?)\\s*${UNIT_HOURS}\\.?)?\\s*(?:(\\d+)\\s*${UNIT_MINUTES}\\.?)?$`, "u")

/**
 * What a person typed as an amount of time, in minutes; null = not an amount.
 * «1:30», «1,5», «2 s 15 dəq», «90 dəq». A bare whole number is hours while it
 * could be a working day («2» → 2 h) and minutes from 13 up («45» → 45 min);
 * the screen always spells out what it understood.
 */
export function parseDuration(raw: string): number | null {
  const text = raw.trim().toLowerCase()
  if (!text) return null
  let minutes: number | null = null
  const clock = text.match(/^(\d{1,2}):([0-5]\d)$/)
  if (clock) minutes = Number(clock[1]) * 60 + Number(clock[2])
  else if (/^\d+$/.test(text)) minutes = Number(text) <= 12 ? Number(text) * 60 : Number(text)
  else if (/^\d*[.,]\d+$/.test(text)) minutes = Math.round(Number(text.replace(",", ".")) * 60)
  else {
    const units = text.match(WITH_UNITS)
    if (units && (units[1] || units[2])) {
      minutes = Math.round(Number((units[1] ?? "0").replace(",", ".")) * 60) + Number(units[2] ?? 0)
    }
  }
  return minutes !== null && minutes >= 0 && minutes <= MAX_ENTRY_MINUTES ? minutes : null
}

/** «1:30» — for a grid, the same in every language. */
export function clockText(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`
}

/** «3 s 30 dəq», «45 dəq», «2 s» — the units come from the reader's language. */
export function durationText(minutes: number, units: { h: string; m: string }): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m} ${units.m}`
  return m === 0 ? `${h} ${units.h}` : `${h} ${units.h} ${m} ${units.m}`
}

// ── calendar days as «YYYY-MM-DD» ───────────────────────────────────────────

const DAY = /^\d{4}-\d{2}-\d{2}$/

export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !DAY.test(value)) return false
  const at = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value
}

export function addDays(day: string, count: number): string {
  const at = new Date(`${day}T00:00:00Z`)
  at.setUTCDate(at.getUTCDate() + count)
  return at.toISOString().slice(0, 10)
}

/** Days from `from` to `to`, both counted. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
}

/** The Monday of the week a day stands in. */
export function weekStart(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
  return addDays(day, -((weekday + 6) % 7))
}

export type TimePeriod = "week" | "month" | "lastMonth"
export const TIME_PERIODS: readonly TimePeriod[] = ["week", "month", "lastMonth"]

export function periodDays(period: TimePeriod, today: string): { from: string; to: string } {
  if (period === "week") return { from: weekStart(today), to: today }
  const first = `${today.slice(0, 7)}-01`
  if (period === "month") return { from: first, to: today }
  const last = addDays(first, -1)
  return { from: `${last.slice(0, 7)}-01`, to: last }
}

// ── the report ──────────────────────────────────────────────────────────────

export const TIME_GROUPS = ["person", "board", "type", "client"] as const
export type TimeGroup = (typeof TIME_GROUPS)[number]

export interface TimeReportTask {
  id: string
  title: string
  taskKey: string | null
  boardId: string | null
  type: string | null
  clientId: string | null
  estimateMinutes: number | null
  /** Everything ever written on the task, by anyone: the estimate is for the whole task. */
  allTimeMinutes: number
}
export interface TimeReportEntry { taskId: string; userId: string | null; day: string; minutes: number }

export interface TimeReportRow {
  /** The person, board, type or client; null — «without one». */
  key: string | null
  minutes: number
  taskCount: number
  overCount: number
  tasks: { id: string; minutes: number }[]
}

/** By how much the whole task has outgrown its estimate; 0 when it has none. */
export function overEstimate(task: Pick<TimeReportTask, "estimateMinutes" | "allTimeMinutes">): number {
  if (!task.estimateMinutes) return 0
  return Math.max(0, task.allTimeMinutes - task.estimateMinutes)
}

const keyOf: Record<TimeGroup, (entry: TimeReportEntry, task: TimeReportTask) => string | null> = {
  person: (entry) => entry.userId,
  board: (_entry, task) => task.boardId,
  type: (_entry, task) => task.type,
  client: (_entry, task) => task.clientId,
}

/** Entries folded by one axis, the longest first; every entry of a known task lands in exactly one row. */
export function groupTime(entries: readonly TimeReportEntry[], tasks: ReadonlyMap<string, TimeReportTask>, by: TimeGroup): TimeReportRow[] {
  const rows = new Map<string | null, Map<string, number>>()
  for (const entry of entries) {
    const task = tasks.get(entry.taskId)
    if (!task) continue
    const key = keyOf[by](entry, task)
    const row = rows.get(key) ?? new Map<string, number>()
    row.set(task.id, (row.get(task.id) ?? 0) + entry.minutes)
    rows.set(key, row)
  }
  return [...rows.entries()]
    .map(([key, byTask]) => {
      const list = [...byTask.entries()].map(([id, minutes]) => ({ id, minutes })).sort((a, b) => b.minutes - a.minutes || a.id.localeCompare(b.id))
      return {
        key,
        minutes: list.reduce((sum, task) => sum + task.minutes, 0),
        taskCount: list.length,
        overCount: list.filter((task) => overEstimate(tasks.get(task.id)!) > 0).length,
        tasks: list,
      }
    })
    .sort((a, b) => b.minutes - a.minutes || String(a.key).localeCompare(String(b.key)))
}
