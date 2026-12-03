import { cn } from "@/lib/utils"

export type PhoneOrderStatusValue = "pending_review" | "confirmed" | "rejected"

const STATUS_COLOUR: Record<PhoneOrderStatusValue, { text: string; dot: string }> = {
  pending_review: { text: "text-amber-600", dot: "bg-amber-500" },
  confirmed: { text: "text-emerald-600", dot: "bg-emerald-500" },
  rejected: { text: "text-muted-foreground", dot: "bg-zinc-400" },
}

/** A status as coloured words with a dot, never a filled pill. */
export function PhoneOrderStatus({ status, label }: { status: PhoneOrderStatusValue; label: string }) {
  const colour = STATUS_COLOUR[status]
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm font-semibold", colour.text)}>
      <span className={cn("h-2 w-2 rounded-full", colour.dot)} />{label}
    </span>
  )
}

/** "284,70" in az/ru, "284.70" in en: two decimals, never rounded further. */
export function formatMoney(amount: string, locale: string) {
  const [whole, fraction = "00"] = amount.split(".")
  const grouped = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(BigInt(whole))
  return `${grouped}${locale === "en" ? "." : ","}${fraction.padEnd(2, "0").slice(0, 2)}`
}

/**
 * Month names written out, not taken from the browser: Chrome ships without Azerbaijani month names and
 * printed «2026 M12 1, 09:44» (owner 2026-12-03: «даты не понятные»). Russian in the genitive: «1 декабря».
 */
const MONTHS: Record<string, string[]> = {
  az: ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"],
  ru: ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
}
const NEAR_DAYS: Record<string, [today: string, yesterday: string]> = {
  az: ["Bu gün", "Dünən"], ru: ["Сегодня", "Вчера"], en: ["Today", "Yesterday"],
}
const two = (value: number) => String(value).padStart(2, "0")
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/**
 * Date and time (default), date only (false) or time only ("time"), on the viewer's clock. Date and time:
 * «Bu gün, 09:44», «Dünən, 18:20», «28 noyabr, 12:47» in this year, «28 noyabr 2025, 12:47» before it.
 * Date only: «01.12.2026».
 */
export function formatOrderDate(iso: string, locale: string, part: true | false | "time" = true, now = new Date()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  const time = `${two(date.getHours())}:${two(date.getMinutes())}`
  if (part === "time") return time
  if (!part) return `${two(date.getDate())}.${two(date.getMonth() + 1)}.${date.getFullYear()}`
  const lang = MONTHS[locale] ? locale : "en"
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (sameDay(date, now)) return `${NEAR_DAYS[lang][0]}, ${time}`
  if (sameDay(date, yesterday)) return `${NEAR_DAYS[lang][1]}, ${time}`
  const month = MONTHS[lang][date.getMonth()]
  const year = date.getFullYear() === now.getFullYear() ? "" : `${lang === "en" ? "," : ""} ${date.getFullYear()}`
  const day = lang === "en" ? `${month} ${date.getDate()}${year}` : `${date.getDate()} ${month}${year}`
  return `${day}, ${time}`
}
