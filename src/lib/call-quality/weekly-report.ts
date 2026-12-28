/**
 * The weekly report on calls (owner 2026-12-22: «не надо чтоб кто-то сидел и слушал… автоматически делается отчёт и
 * посылается руководящим людям»). On Monday morning the people who lead get one letter about the week that ended:
 * how many calls were analysed, how customers left, which calls to open, and how each operator did.
 *
 * Pure: the setting, the organization's week, when the letter is due, and what the letter holds. The counting over the
 * database and the sending are weekly-report-run.ts; the words and the drawing are weekly-report-letter.ts.
 *
 * Off until a manager or an administrator switches it on: a letter with people's marks is not sent on our own word.
 */
import { zoneDay } from "@/lib/sequence-touch-digest"
import { localDateTimeToUtc } from "@/lib/timezone"
import type { PersonRow, QuestionStat } from "./people"
import type { BoardTiles } from "./store"
import type { SignalKind } from "./types"

export const REPORT_PEOPLE_MAX = 20
/** Monday, from nine; the pass goes on until one, so a restart at nine costs nobody the letter. */
export const REPORT_HOUR = 9
const REPORT_LAST_HOUR = 13
export const REPORT_CALLS_SHOWN = 5

export interface WeeklyReportSettings {
  enabled: boolean
  /** When it was last switched on (ISO): the first letter is the one of the next Monday. */
  enabledAt: string | null
  /** Who gets it. Empty — every manager and administrator who has telephony open. */
  people: string[]
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null

const ids = (value: unknown[]): string[] =>
  [...new Set(value.filter((id): id is string => typeof id === "string" && id.trim() !== "").map((id) => id.trim()))]

/** `Organization.settings.callQuality.weeklyReport`; nothing stored — switched off. */
export function readWeeklyReportSettings(settings: unknown): WeeklyReportSettings {
  const stored = record(record(record(settings)?.callQuality)?.weeklyReport) ?? {}
  return {
    enabled: stored.enabled === true,
    enabledAt: typeof stored.enabledAt === "string" && !Number.isNaN(Date.parse(stored.enabledAt)) ? stored.enabledAt : null,
    people: Array.isArray(stored.people) ? ids(stored.people).slice(0, REPORT_PEOPLE_MAX) : [],
  }
}

/** What was sent, checked; only the keys that were sent change. */
export function mergeWeeklyReportInput(current: WeeklyReportSettings, body: unknown, now: Date): WeeklyReportSettings | null {
  const sent = record(body)
  if (!sent || Object.keys(sent).some((key) => key !== "enabled" && key !== "people")) return null
  const next = { ...current, people: [...current.people] }
  if ("enabled" in sent) {
    if (typeof sent.enabled !== "boolean") return null
    next.enabled = sent.enabled
  }
  if ("people" in sent) {
    if (!Array.isArray(sent.people) || sent.people.some((id) => typeof id !== "string" || !id.trim())) return null
    next.people = ids(sent.people)
    if (next.people.length > REPORT_PEOPLE_MAX) return null
  }
  if (next.enabled && !current.enabled) next.enabledAt = now.toISOString()
  return next
}

/** The people chosen, of those who may get it; none chosen, or none of them left — everybody who may. */
export function reportRecipients<P extends { id: string }>(settings: WeeklyReportSettings, eligible: readonly P[]): P[] {
  const chosen = eligible.filter((person) => settings.people.includes(person.id))
  return chosen.length > 0 ? chosen : [...eligible]
}

/* ── The organization's week ── */

const addDays = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10)
const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7))

export interface ReportWeek {
  /** Its Monday and its Sunday, as calendar days of the organization. */
  first: string
  last: string
  from: Date
  to: Date
}

const weekOf = (monday: string, zone: string): ReportWeek => ({
  first: monday, last: addDays(monday, 6),
  from: localDateTimeToUtc(`${monday}T00:00`, zone), to: localDateTimeToUtc(`${addDays(monday, 7)}T00:00`, zone),
})

/** `back` — 0 for the week that is going on, 1 for the last whole one, 2 for the one before it. */
export function reportWeek(now: Date, zone: string, back: number): ReportWeek {
  return weekOf(addDays(mondayOf(zoneDay(now, zone).day), -7 * back), zone)
}

/** Whether the letters leave now: Monday morning by the organization's clock, for a report that was on before nine. */
export function reportIsDue(settings: WeeklyReportSettings, now: Date, zone: string, from = REPORT_HOUR): boolean {
  if (!settings.enabled) return false
  const { day, hour } = zoneDay(now, zone)
  if (day !== mondayOf(day) || hour < from || hour >= REPORT_LAST_HOUR) return false
  return !settings.enabledAt || Date.parse(settings.enabledAt) < localDateTimeToUtc(`${day}T0${from}:00`, zone).getTime()
}

/** The day of the next letter: this Monday until nine, the following one after. */
export function nextReportDay(now: Date, zone: string, from = REPORT_HOUR): string {
  const { day, hour } = zoneDay(now, zone)
  const monday = mondayOf(day)
  return day === monday && hour < from ? monday : addDays(monday, 7)
}

/* ── What the letter holds ── */

export interface ReportCall {
  id: string
  at: Date
  /** The operator's name; null for the AI operator (`ai`) and for a call nobody is named on. */
  operator: string | null
  ai: boolean
  kind: SignalKind
  urgent: boolean
}

export interface WeeklyReport {
  week: ReportWeek
  zone: string
  tiles: BoardTiles
  /** The same numbers a week earlier; null when nothing was analysed then — there is nothing to compare with. */
  before: BoardTiles | null
  /** How customers ended the analysed calls, by their words. */
  moods: { pleased: number; neutral: number; upset: number }
  calls: ReportCall[]
  operators: Array<PersonRow & { name: string | null }>
  team: PersonRow
  /** The checklist over the whole team: what is done nearly always, and what is often left out. */
  strengths: QuestionStat[]
  workOn: QuestionStat[]
}

/** No finished call that could be read: there is nothing to write a letter about. */
export const reportIsEmpty = (report: WeeklyReport) => report.tiles.readable === 0 && report.tiles.analysed === 0
