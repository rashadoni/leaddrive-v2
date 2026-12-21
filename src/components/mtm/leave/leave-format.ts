import { formatDate } from "@/lib/format-date"
import type { LeaveSpanTone } from "@/lib/mtm/leave-contract"

/** How the leave screens write dates, days and kinds. */
const utc = (value: string) => `${value}T12:00:00.000Z`
export const leaveDay = (value: string, locale: string, year = false) => formatDate(utc(value), locale, { day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" })
export const leaveMonth = (value: string, locale: string, year = true) => formatDate(utc(value), locale, { month: "long", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" })
export const leaveDotted = (value: string) => `${value.slice(8)}.${value.slice(5, 7)}.${value.slice(0, 4)}`
/** «18–31 yanvar», «28 dekabr – 10 yanvar». */
export function leaveRange(from: string, to: string, locale: string, year = false): string {
  if (from === to) return leaveDay(from, locale, year)
  if (locale !== "en" && from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8))}–${leaveDay(to, locale, year)}`
  return `${leaveDay(from, locale)} – ${leaveDay(to, locale, year)}`
}
export const leaveNumber = (value: number, locale: string) => new Intl.NumberFormat(locale === "en" ? "en" : "ru", { maximumFractionDigits: 2 }).format(value).replace(/^-/, "−")
export const leaveKindName = (names: { az: string; ru: string; en: string }, locale: string) => names[locale === "az" || locale === "ru" ? locale : "en"]
/** A figure is coloured only when it asks for something. */
export const leaveFigureClass = (days: number | null) => days === null ? "" : days < 0 ? "text-rose-700 dark:text-rose-300" : days <= 3 ? "text-amber-700 dark:text-amber-300" : ""

/** The four colours of the calendar; waiting requests take the same one, striped. */
export const LEAVE_TONE_COLOR: Record<LeaveSpanTone, string> = { leave: "#0f7fb8", sick: "#c2410c", trip: "#0b7f5b", other: "#6d5bb0" }
export const leaveStripes = (tone: LeaveSpanTone) => `repeating-linear-gradient(135deg, hsl(var(--card)) 0 5px, color-mix(in srgb, ${LEAVE_TONE_COLOR[tone]} 24%, hsl(var(--card))) 5px 10px)`
export const leaveInitials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]!.toLocaleUpperCase("az")).join("")

export const LEAVE_API = "/api/v1/mtm/attendance/leave"
/** One request: the data, or the server's code for what went wrong. */
export async function leaveRequest<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<{ ok: true; data: T } | { ok: false; code: string; status: number }> {
  const { json, ...rest } = init ?? {}
  try {
    const response = await fetch(path, { cache: "no-store", ...rest, ...(json === undefined ? {} : { body: JSON.stringify(json), headers: { "Content-Type": "application/json" } }) })
    const body = await response.json().catch(() => null)
    if (response.ok && body?.success === true) return { ok: true, data: body.data as T }
    return { ok: false, code: typeof body?.code === "string" ? body.code : "", status: response.status }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error
    return { ok: false, code: "NETWORK", status: 0 }
  }
}
const PROBLEMS: Record<string, string> = {
  NETWORK: "problemNetwork", MTM_LEAVE_CHANGED: "problemChanged", MTM_LEAVE_INVALID: "problemInvalid", MTM_LEAVE_ADMIN_REQUIRED: "problemOwn",
  MTM_LEAVE_HIRE_DATE_RECORDED: "problemHireRecorded", MTM_LEAVE_HIRE_DATE_FUTURE: "problemHireFuture", MTM_LEAVE_HIRE_DATE_REQUIRED: "problemHireRequired",
  MTM_LEAVE_ORDER_NUMBER_TAKEN: "problemNumberTaken", MTM_LEAVE_ORDER_EXISTS: "problemOrderExists", MTM_LEAVE_ORDER_LEAVE_UNAVAILABLE: "problemOrderLeave",
  MTM_ATTENDANCE_REQUEST_CHANGED: "problemRequestChanged", MTM_ATTENDANCE_REQUEST_ALREADY_DECIDED: "problemRequestChanged", MTM_ATTENDANCE_REQUEST_AWAITING_HR: "problemAwaitingHr",
  MTM_ATTENDANCE_REQUEST_SELF_APPROVAL: "problemSelf", MTM_ATTENDANCE_EMPLOYEE_ADMIN_REQUIRED: "problemForbidden", MTM_ATTENDANCE_DECISION_FORBIDDEN: "problemForbidden",
}
/** The words for a refusal, as a key of `personnelLeave`. */
export const leaveProblem = (code: string) => PROBLEMS[code] ?? "problemUnknown"
