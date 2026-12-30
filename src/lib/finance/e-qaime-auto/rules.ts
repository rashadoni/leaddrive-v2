/**
 * «Qaimələr özü yenilənir» (owner 2026-12-31, docs/mockups/e-qaime-auto — «Давай, строй»): after one sign-in on the tax portal
 * the extension reads new invoices by itself while Chrome is open. When it may, how far back it looks, what the band
 * says and when a person is called — decided here, for the server, the screen and the minute's tick alike. Pure.
 *
 * Off until a person switches it on: a sign-in on the tax portal kept alive is their decision.
 */
export const EVERY = [15, 30, 60] as const
export type Every = (typeof EVERY)[number]
export interface AutoSettings { on: boolean; every: Every; from: number; to: number; days: "work" | "all"; people: string[]; push: boolean }
/** Hours that can be chosen, both ends. */
export const HOURS = { first: 6, last: 23 } as const
export const PEOPLE_MAX = 20
export const AUTO_OFF: AutoSettings = { on: false, every: 15, from: 9, to: 18, days: "work", people: [], push: true }
/** The extension that knows how to read by itself. */
export const AUTO_SINCE_VERSION = "1.2.0"

const hour = (value: unknown, otherwise: number) => (Number.isInteger(value) && (value as number) >= HOURS.first && (value as number) <= HOURS.last ? value as number : otherwise)
/** What the organization keeps, whatever was written there: what cannot be read is the default. */
export function readAutoSettings(orgSettings: unknown): AutoSettings {
  const kept = (orgSettings as { eQaimeAuto?: Partial<AutoSettings> } | null)?.eQaimeAuto
  if (!kept || typeof kept !== "object") return AUTO_OFF
  const [from, to] = [hour(kept.from, AUTO_OFF.from), hour(kept.to, AUTO_OFF.to)]
  return {
    on: kept.on === true,
    every: EVERY.find((one) => one === kept.every) ?? AUTO_OFF.every,
    ...(from < to ? { from, to } : { from: AUTO_OFF.from, to: AUTO_OFF.to }),
    days: kept.days === "all" ? "all" : "work",
    people: Array.isArray(kept.people) ? kept.people.filter((id): id is string => typeof id === "string").slice(0, PEOPLE_MAX) : [],
    push: kept.push !== false,
  }
}

/** The organization's own clock: its day, the minute of the day, and Monday as 1. */
export interface Clock { day: string; minute: number; weekday: number }
export function clockOf(at: Date, zone: string): Clock {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(at).map((part) => [part.type, part.value]))
  const day = `${parts.year}-${parts.month}-${parts.day}`
  return { day, minute: Number(parts.hour) * 60 + Number(parts.minute), weekday: new Date(`${day}T00:00:00Z`).getUTCDay() || 7 }
}
const worksOn = (settings: AutoSettings, weekday: number) => settings.days === "all" || weekday <= 5
export const isOpen = (settings: AutoSettings, clock: Clock) => settings.on && worksOn(settings, clock.weekday) && clock.minute >= settings.from * 60 && clock.minute <= settings.to * 60

export type Outcome = "running" | "done" | "failed" | "signed_out"
export interface Reading { startedAt: Date; outcome: Outcome; fresh: number }
const MINUTE = 60_000
/** A reading that never said it ended: its tab was closed. */
export const LOST_MS = 10 * MINUTE
/** After one that failed: not at once again, and not a whole hour later. */
const RETRY_MS = 5 * MINUTE
/** So far back statuses still move: an answer is given, a sent one is agreed. */
const LOOK_BACK_DAYS = 35

/** May the extension read now, may it keep the sign-in alive, and when it asks again. */
export function autoTurn(settings: AutoSettings, clock: Clock, last: Reading | null, now: Date): { due: boolean; keep: boolean; askIn: number } {
  if (!isOpen(settings, clock)) return { due: false, keep: false, askIn: 300 }
  if (!last) return { due: true, keep: true, askIn: 60 }
  const passed = now.getTime() - last.startedAt.getTime()
  const gap = last.outcome === "running" ? LOST_MS : last.outcome === "done" ? settings.every * MINUTE : last.outcome === "failed" ? RETRY_MS : 0
  const left = gap - passed
  return left <= 0 ? { due: true, keep: true, askIn: 60 } : { due: false, keep: true, askIn: Math.min(300, Math.max(15, Math.ceil(left / 1000))) }
}

const DAY = 86_400_000
/** From which day a reading by itself looks; null — nothing was read yet, the extension takes its usual first period. */
export function lookBackFrom(today: string, lastDoneDay: string | null): string | null {
  if (!lastDoneDay) return null
  const usual = Date.parse(`${today}T00:00:00Z`) - LOOK_BACK_DAYS * DAY
  const gap = Date.parse(`${lastDoneDay}T00:00:00Z`) - LOOK_BACK_DAYS * DAY
  return new Date(Math.min(usual, gap)).toISOString().slice(0, 10)
}

/** off · resting — outside the hours · signin — nobody has signed in today · stopped — it was reading today and no more · reading. */
export type AutoState = "off" | "resting" | "signin" | "stopped" | "reading"
export function autoState(settings: AutoSettings, clock: Clock, lastDone: { day: string; minute: number } | null): AutoState {
  if (!settings.on) return "off"
  if (!isOpen(settings, clock)) return "resting"
  if (!lastDone || lastDone.day !== clock.day) return "signin"
  return clock.minute - lastDone.minute <= settings.every * 2 + 5 ? "reading" : "stopped"
}

/** When it reads next: today's minute, or the day it opens again. */
export function nextReading(settings: AutoSettings, clock: Clock, lastDone: { day: string; minute: number } | null): { day: string; minute: number } | null {
  if (!settings.on) return null
  if (isOpen(settings, clock)) {
    const minute = lastDone?.day === clock.day ? lastDone.minute + settings.every : clock.minute
    if (minute <= settings.to * 60) return { day: clock.day, minute: Math.max(minute, clock.minute) }
  } else if (worksOn(settings, clock.weekday) && clock.minute < settings.from * 60) return { day: clock.day, minute: settings.from * 60 }
  for (let ahead = 1; ahead <= 7; ahead++) {
    if (worksOn(settings, ((clock.weekday - 1 + ahead) % 7) + 1)) return { day: new Date(Date.parse(`${clock.day}T00:00:00Z`) + ahead * DAY).toISOString().slice(0, 10), minute: settings.from * 60 }
  }
  return null
}

/** How long nobody is troubled: a person comes to work, or signs in again by themselves. */
const SIGN_IN_GRACE = 30
const STOPPED_GRACE = 15
/** An organization that has not read for so long is not called every morning. */
const FORGOTTEN_DAYS = 14
/** Whether somebody has to be told now that nothing is being read. `toldDay` — when it was last said about this very silence. */
export function callsForSignIn(settings: AutoSettings, clock: Clock, lastDone: { day: string; minute: number } | null, toldDay: string | null): "signin" | "stopped" | null {
  const state = autoState(settings, clock, lastDone)
  if (!lastDone || toldDay === clock.day || (state !== "signin" && state !== "stopped")) return null
  if (Date.parse(`${clock.day}T00:00:00Z`) - Date.parse(`${lastDone.day}T00:00:00Z`) > FORGOTTEN_DAYS * DAY) return null
  if (state === "signin") return clock.minute >= settings.from * 60 + SIGN_IN_GRACE ? state : null
  return clock.minute - lastDone.minute > settings.every * 2 + 5 + STOPPED_GRACE ? state : null
}

export interface Ribbon { from: number; to: number; open: [number, number]; now: number; ticks: { at: number; state: "read" | "missed" | "ahead" }[]; marks: { at: number; count: number }[] }
/** The day as a line: what was read, what was missed since, what is ahead. A later reading catches up, so nothing before it is missed. */
export function ribbonOf(settings: AutoSettings, clock: Clock, readings: readonly { minute: number; fresh: number }[]): Ribbon {
  const read = [...readings].sort((a, b) => a.minute - b.minute)
  const last = read.at(-1)?.minute ?? -1
  const works = settings.on && worksOn(settings, clock.weekday)
  const ticks: Ribbon["ticks"] = read.map((one) => ({ at: one.minute, state: "read" }))
  if (works) for (let at = settings.from * 60; at <= settings.to * 60; at += settings.every) {
    if (at > clock.minute) ticks.push({ at, state: "ahead" })
    else if (at >= last + settings.every) ticks.push({ at, state: "missed" })
  }
  const edges = [settings.from * 60, settings.to * 60, clock.minute, ...read.map((one) => one.minute)]
  return {
    from: Math.max(0, Math.floor((Math.min(...edges) - 60) / 60) * 60), to: Math.min(1440, Math.ceil((Math.max(...edges) + 60) / 60) * 60),
    open: [settings.from * 60, settings.to * 60], now: clock.minute, ticks, marks: read.filter((one) => one.fresh > 0).map((one) => ({ at: one.minute, count: one.fresh })),
  }
}
export const readingsADay = (settings: Pick<AutoSettings, "from" | "to" | "every">) => Math.floor(((settings.to - settings.from) * 60) / settings.every) + 1
