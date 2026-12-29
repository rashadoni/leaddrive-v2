/**
 * The days a KPI Arena board counts. Pure, so the browser and the tests may use it too.
 *
 * `now` — the running period up to this moment; `previous` — the whole period before it, which is where a person stood when
 * it ended. Week and day are rolling; month, quarter and year follow the organization's calendar.
 */
import { dateInputValueInTimezone, localDateTimeToUtc } from "@/lib/timezone"
import type { LeaderboardPeriod } from "./types"

export interface ScoreWindow {
  period: LeaderboardPeriod
  start?: Date
  /** Exclusive. */
  end: Date
  timezone: string
  /** When the whole calendar period is over; null for rolling ones. */
  closes: Date | null
  /** 0…1: how much of the period has passed. Behind a target is behind only for the days already gone. */
  elapsed: number
}

const DAY = 86_400_000
const MONTHS: Partial<Record<LeaderboardPeriod, number>> = { month: 1, quarter: 3, year: 12 }

const localMonth = (moment: Date, timezone: string) => {
  const [year, month] = dateInputValueInTimezone(moment, timezone).split("-").map(Number)
  return year * 12 + month - 1
}
const monthStart = (index: number, timezone: string) => localDateTimeToUtc(`${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01T00:00`, timezone)

/** The calendar period `back` periods before the one `now` is in: 0 — the running one, cut at `now`. */
export function scoreWindow(period: LeaderboardPeriod, now: Date, timezone: string, back = 0): ScoreWindow | null {
  if (period === "all") return back ? null : { period, end: now, timezone, closes: null, elapsed: 1 }
  const months = MONTHS[period]
  if (!months) {
    const length = (period === "day" ? 1 : 7) * DAY, end = new Date(now.getTime() - back * length)
    return { period, start: new Date(end.getTime() - length), end, timezone, closes: null, elapsed: 1 }
  }
  const first = Math.floor(localMonth(now, timezone) / months) * months - back * months
  const start = monthStart(first, timezone), whole = monthStart(first + months, timezone)
  const end = back ? whole : now
  return { period, start, end, timezone, closes: whole, elapsed: Math.min(1, (end.getTime() - start.getTime()) / (whole.getTime() - start.getTime())) }
}

export const previousWindow = (window: ScoreWindow, now: Date) => scoreWindow(window.period, now, window.timezone, 1)

/** The moments of a window as a database condition. */
export const within = (window: ScoreWindow) => ({ ...(window.start ? { gte: window.start } : {}), lt: window.end })

export const localDay = (moment: Date, timezone: string) => dateInputValueInTimezone(moment, timezone)

/**
 * Done in time, as it stood when the window closed. A deadline is a day: work finished on it is in time whatever hour is
 * written; something finished later than the window was still open then.
 */
export const inTime = (doneAt: Date | null, due: Date, window: ScoreWindow) => doneAt !== null && doneAt < window.end && localDay(doneAt, window.timezone) <= localDay(due, window.timezone)

/** Still open and past its day when the window closed. */
export const lateOpen = (doneAt: Date | null, due: Date, window: ScoreWindow) => (doneAt === null || doneAt >= window.end) && localDay(due, window.timezone) < localDay(window.end, window.timezone)

/** Whole days after today until the period ends; 0 — today is its last one. */
export const daysLeft = (window: ScoreWindow) => (window.closes ? Math.max(0, Math.ceil((window.closes.getTime() - window.end.getTime()) / DAY) - 1) : null)
