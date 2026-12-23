import { isValidTimezone, localDateTimeToUtc } from "@/lib/timezone"

/**
 * The moment a date field names. A form sends the instant itself («2026-12-25T15:00:00.000Z»); a value
 * without an offset («2026-12-25T19:00», an integration or a tab opened before 2026-12-23) is the
 * organization's own clock. Until then it was read as UTC, so an evening typed as 19:00 in Baku was
 * shown to the guests as 23:00.
 */
export function parseEventTime(value: string, timezone: string): Date | null {
  const text = value.trim()
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(text)) {
    try {
      return localDateTimeToUtc(text.slice(0, 16), isValidTimezone(timezone) ? timezone : "UTC")
    } catch {
      return null
    }
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return parseEventTime(`${text}T00:00`, timezone)
  const moment = new Date(text)
  return Number.isNaN(moment.getTime()) ? null : moment
}

/** What a `datetime-local` field shows for a stored moment, on the reader's own clock. */
export function toDateTimeInput(value: string | Date | null | undefined): string {
  if (!value) return ""
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  const pad = (part: number) => String(part).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** The moment a `datetime-local` field names on the reader's own clock, as the server stores it. */
export function fromDateTimeInput(value: string): string {
  if (!value) return ""
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "" : date.toISOString()
}
