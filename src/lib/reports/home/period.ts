/** The periods of «Analytics» and the same days of the period before: 1–25 December stands against 1–25 November. */
export const HOME_PERIODS = ["week", "month", "quarter", "year"] as const
export type HomePeriod = (typeof HOME_PERIODS)[number]
export const isHomePeriod = (value: unknown): value is HomePeriod => HOME_PERIODS.includes(value as HomePeriod)

/** Days «YYYY-MM-DD», both ends included. */
export interface DayRange { from: string; to: string }

const DAY_MS = 86_400_000
const at = (day: string) => Date.parse(`${day}T00:00:00Z`)
const text = (ms: number) => new Date(ms).toISOString().slice(0, 10)
export const addDays = (day: string, days: number) => text(at(day) + days * DAY_MS)

/** The same date `months` earlier; the last day of a shorter month. */
function monthsBefore(day: string, months: number): string {
  const [year, month, date] = day.split("-").map(Number)
  const last = new Date(Date.UTC(year, month - months, 0)).getUTCDate()
  return text(Date.UTC(year, month - 1 - months, Math.min(date, last)))
}

export function periodDays(period: HomePeriod, today: string): { now: DayRange; before: DayRange } {
  if (period === "week") {
    const from = addDays(today, -((new Date(at(today)).getUTCDay() + 6) % 7))
    return { now: { from, to: today }, before: { from: addDays(from, -7), to: addDays(today, -7) } }
  }
  const [year, month] = today.split("-").map(Number)
  const months = { month: 1, quarter: 3, year: 12 }[period]
  const from = text(Date.UTC(year, period === "month" ? month - 1 : period === "quarter" ? Math.floor((month - 1) / 3) * 3 : 0, 1))
  return { now: { from, to: today }, before: { from: monthsBefore(from, months), to: monthsBefore(today, months) } }
}

export function monthDays(month: string): DayRange {
  const [year, number] = month.split("-").map(Number)
  return { from: `${month}-01`, to: text(Date.UTC(year, number, 0)) }
}
