/** Sums and days of the letter, written as the screen writes them (components/invoices/board/kit), with no React here. */
import { getCurrencySymbol } from "@/lib/currency"
import { formatDate } from "@/lib/format-date"

export function sumText(amount: number, currency: string, locale: string): string {
  const [whole, part] = Math.abs(amount).toFixed(2).split(".")
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, locale === "en" ? "," : "\u00a0")
  return `${amount < 0 ? "−" : ""}${grouped}${part === "00" ? "" : `${locale === "en" ? "." : ","}${part}`}\u00a0${getCurrencySymbol(currency)}`
}
export const dayText = (day: string, locale: string): string => formatDate(new Date(`${day}T00:00:00.000Z`), locale, { day: "numeric", month: "long", timeZone: "UTC" })
