import { getCurrencySymbol } from "@/lib/currency"
import { formatDate, formatDateTime } from "@/lib/format-date"

const DATE_LOCALE: Record<string, string> = { az: "az-AZ", ru: "ru-RU", en: "en-GB" }

// Through the app's own formatters: Chrome has no Azerbaijani date and number data («M12 7», «1,200»).
export function eventDay(value: string | Date, locale: string): string {
  return formatDate(value, DATE_LOCALE[locale] ?? locale, { day: "numeric", month: "short", year: "numeric" })
}

export function eventMoment(value: string | Date, locale: string): string {
  return formatDateTime(value, DATE_LOCALE[locale] ?? locale, { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })
}

export function eventMonth(value: string | Date, locale: string): string {
  return formatDate(value, DATE_LOCALE[locale] ?? locale, { month: "short" }).replace(/\.$/, "")
}

export function eventNumber(value: number, locale: string): string {
  return value.toLocaleString(locale === "az" ? "ru" : locale, { maximumFractionDigits: 2 })
}

export function eventMoney(value: number, locale: string): string {
  return `${eventNumber(value, locale)} ${getCurrencySymbol()}`
}
