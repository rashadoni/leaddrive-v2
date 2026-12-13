/**
 * A person's birthday, of which the year is often not given: a salon asks «когда вас поздравить?», not
 * «сколько вам лет?» (owner, 2026-12-13, mockup «Необязательные поля клиента и Ad günləri»).
 *
 * There is one column, `Contact.dateOfBirth`, read by the loyalty birthday bonus by its month and day.
 * A birthday without a year is kept there under 1604 — a leap year, so 29 February fits, and the one
 * phone address books use for the same thing. So the year of that column is never printed as it is:
 * every reader goes through `readBirthday`.
 *
 * Days are calendar days without a zone: the column holds UTC midnight, and every step here stays in
 * UTC or in «YYYY-MM-DD» — a birthday does not move because the reader is in Baku.
 *
 * Pure: the screens, the routes and the morning notice all read it.
 */
import { formatDate } from "@/lib/format-date"

export const BIRTHDAY_WITHOUT_YEAR = 1604
export const OLDEST_BIRTH_YEAR = 1900

export interface Birthday {
  day: number
  month: number
  /** Null — the person did not give it. */
  year: number | null
}

const DAY_MS = 86_400_000
const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
const two = (value: number) => String(value).padStart(2, "0")

/** Days of a month; without a year February has its 29th. */
export function daysInMonth(month: number, year: number | null): number {
  return new Date(Date.UTC(year ?? BIRTHDAY_WITHOUT_YEAR, month, 0)).getUTCDate()
}

export function readBirthday(value: Date | string | null | undefined): Birthday | null {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const year = date.getUTCFullYear()
  return { day: date.getUTCDate(), month: date.getUTCMonth() + 1, year: year === BIRTHDAY_WITHOUT_YEAR ? null : year }
}

/** «YYYY-MM-DD» for the column, or null when there is no such day or it has not come yet. */
export function birthdayToIso(birthday: Birthday, now: Date = new Date()): string | null {
  const { day, month, year } = birthday
  if (![day, month].every(Number.isInteger) || month < 1 || month > 12 || day < 1 || day > daysInMonth(month, year)) return null
  if (year !== null && (!Number.isInteger(year) || year < OLDEST_BIRTH_YEAR)) return null
  const iso = `${year ?? BIRTHDAY_WITHOUT_YEAR}-${two(month)}-${two(day)}`
  // A day ahead of UTC is still «today» somewhere.
  return year !== null && Date.parse(`${iso}T00:00:00Z`) > now.getTime() + DAY_MS ? null : iso
}

/** The day it is celebrated in a year: 29 February is kept on the 28th when there is no 29th. */
function celebratedOn(birthday: Pick<Birthday, "day" | "month">, year: number): number {
  const day = birthday.month === 2 && birthday.day === 29 && !isLeap(year) ? 28 : birthday.day
  return Date.UTC(year, birthday.month - 1, day)
}

/** The next time it comes, counted from a calendar day «YYYY-MM-DD»: how many days away, and on which day. */
export function nextBirthday(birthday: Pick<Birthday, "day" | "month">, today: string): { inDays: number; on: string } {
  const start = Date.parse(`${today}T00:00:00Z`)
  const year = new Date(start).getUTCFullYear()
  const at = celebratedOn(birthday, year) >= start ? celebratedOn(birthday, year) : celebratedOn(birthday, year + 1)
  return { inDays: Math.round((at - start) / DAY_MS), on: new Date(at).toISOString().slice(0, 10) }
}

/** «MM-DD» of every birthday celebrated from `today` on, for `days` days ahead — what a query looks for. */
export function birthdayKeys(today: string, days: number): string[] {
  const start = Date.parse(`${today}T00:00:00Z`)
  const keys = new Set<string>()
  for (let step = 0; step <= days; step += 1) {
    const date = new Date(start + step * DAY_MS)
    const key = date.toISOString().slice(5, 10)
    keys.add(key)
    if (key === "02-28" && !isLeap(date.getUTCFullYear())) keys.add("02-29")
  }
  return [...keys]
}

/** «14 dekabr 1990», or «14 dekabr» when the year was not given. */
export function birthdayText(birthday: Birthday, locale: string): string {
  const date = new Date(Date.UTC(birthday.year ?? BIRTHDAY_WITHOUT_YEAR, birthday.month - 1, birthday.day))
  return formatDate(date, locale, { day: "numeric", month: "long", ...(birthday.year === null ? {} : { year: "numeric" }), timeZone: "UTC" })
}

/** The twelve months as a list to choose from. */
export function monthNames(locale: string): string[] {
  return Array.from({ length: 12 }, (_, index) => formatDate(new Date(Date.UTC(2024, index, 1)), locale, { month: "long", timeZone: "UTC" }))
}
