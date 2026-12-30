import { formatDate } from "@/lib/format-date"

/** Chrome has no `az` numbers and falls back to the language of the machine: «5,000 pieces» would read as five there. */
const numbersOf = (locale?: string) => (locale?.startsWith("en") ? "en-US" : "ru-RU")

/** Money as the API sends it (Decimal as a string, or null when hidden from this reader). */
export function formatMoney(value: string | number | null | undefined, currency?: string | null, locale?: string): string {
  if (value === null || value === undefined || value === "") return "—"
  const n = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(n)) return "—"
  const text = n.toLocaleString(numbersOf(locale), { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return currency ? `${text} ${currency}` : text
}

export function formatQuantity(value: string | number | null | undefined, locale?: string): string {
  if (value === null || value === undefined || value === "") return "—"
  const n = typeof value === "number" ? value : Number(value)
  return Number.isFinite(n) ? n.toLocaleString(numbersOf(locale), { maximumFractionDigits: 4 }) : "—"
}

/**
 * A day as «08 dek 2026». Through the app's formatDate: Chrome's ICU has no
 * `az` data and `toLocaleDateString("az", …)` prints «2026 M12 08» there.
 */
export function formatDay(value: string | null | undefined, locale?: string): string {
  if (!value) return "—"
  return formatDate(value, locale || "az", { day: "2-digit", month: "short", year: "numeric" }) || "—"
}

/** yyyy-mm-dd for an <input type="date">. */
export function dayInputValue(value: string | null | undefined): string {
  return value ? new Date(value).toISOString().slice(0, 10) : ""
}
