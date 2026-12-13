/**
 * A request in words: what its heading says on the screen, in a notice, in the
 * bot. Pure, in the reader's language.
 */
import type { Locale } from "@/i18n/routing"
import { isReadyKey, workingDays, type ReadyKey, type RequestItem } from "@/lib/requests/types"

export const READY_NAMES: Record<Locale, Record<ReadyKey, string>> = {
  az: { leave: "Məzuniyyət və icazə", expense: "Xərc", purchase: "Satınalma", free: "Sərbəst sorğu" },
  ru: { leave: "Отпуск и отгул", expense: "Расход", purchase: "Покупка", free: "Свободная заявка" },
  en: { leave: "Leave", expense: "Expense", purchase: "Purchase", free: "Other request" },
}

const MONTHS: Record<Locale, string[]> = {
  az: ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"],
  ru: ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
}

const langOf = (locale: string): Locale => (locale === "ru" || locale === "en" ? locale : "az")

export function typeLabel(locale: string, type: { typeKey: string; typeName: string | null }): string {
  return type.typeName?.trim() || (isReadyKey(type.typeKey) ? READY_NAMES[langOf(locale)][type.typeKey] : type.typeKey)
}

/** "YYYY-MM-DD" → «22 dekabr»; the year only when it is not the one given. */
export function dayLabel(locale: string, day: string, year: number): string {
  const [y, m, d] = day.split("-").map(Number)
  return `${d} ${MONTHS[langOf(locale)][m - 1]}${y === year ? "" : ` ${y}`}`
}

export function periodLabel(locale: string, from: string, to: string, year: number, time?: { start: string | null; end: string | null }): string {
  if (from === to) return `${dayLabel(locale, from, year)}${time?.start && time.end ? `, ${time.start}–${time.end}` : ""}`
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8))}–${dayLabel(locale, to, year)}`
  return `${dayLabel(locale, from, year)} — ${dayLabel(locale, to, year)}`
}

export function workingDaysLabel(locale: string, from: string, to: string): string {
  const n = workingDays(from, to)
  const lang = langOf(locale)
  if (lang === "az") return `${n} iş günü`
  if (lang === "en") return `${n} working ${n === 1 ? "day" : "days"}`
  const tail = n % 10 === 1 && n % 100 !== 11 ? "рабочий день" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? "рабочих дня" : "рабочих дней"
  return `${n} ${tail}`
}

const SYMBOLS: Record<string, string> = { AZN: "₼", USD: "$", EUR: "€", RUB: "₽", TRY: "₺", GBP: "£" }

export function amountLabel(locale: string, amount: number, currency: string): string {
  const [whole, cents] = amount.toFixed(2).split(".")
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, langOf(locale) === "en" ? "," : " ")
  return `${grouped}${langOf(locale) === "en" ? "." : ","}${cents} ${SYMBOLS[currency] ?? currency}`
}

export interface RequestWords {
  typeKey: string
  typeName: string | null
  title: string | null
  periodStart: string | null
  periodEnd: string | null
  startTime: string | null
  endTime: string | null
  items?: RequestItem[]
}

/** «Xərc: Gəncəyə ezamiyyət», «Məzuniyyət və icazə: 22–26 dekabr». */
export function requestHeading(locale: string, request: RequestWords, now: Date = new Date()): string {
  const about =
    request.title?.trim() ||
    (request.periodStart && request.periodEnd
      ? periodLabel(locale, request.periodStart, request.periodEnd, now.getUTCFullYear(), { start: request.startTime, end: request.endTime })
      : "")
  const label = typeLabel(locale, request)
  return about ? `${label}: ${about}` : label
}
