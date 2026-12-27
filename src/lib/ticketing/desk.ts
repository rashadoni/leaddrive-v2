/**
 * What the Service Desk says about a request (owner 2026-12-27: «интерактивные, интуитивные, с виджетами»; mock-up
 * docs/mockups/service-desk): whose turn it is, how much of the promised time is left, and what to answer first.
 *
 * Pure: the list, one request's card and their tests read the same rules.
 */

export type DeskTurn = "us" | "them"
export type DeskTone = "good" | "warn" | "bad" | "done"
export type DeskShelf = "first" | "us" | "them" | "done"

export const DESK_SHELVES: readonly DeskShelf[] = ["first", "us", "them", "done"]

export interface DeskItem {
  id: string
  status: string
  priority: string
  createdAt: string
  slaDueAt?: string | null
  assignedTo?: string | null
  /** Whose turn it is; the server reads it from the last word everybody sees. */
  turn?: DeskTurn | null
}

const HOUR = 3_600_000
/** Under two hours the bar turns orange: the same border the table has always had. */
export const WARN_MS = 2 * HOUR
/** «Əvvəlcə bunlar»: what has to be answered before lunch, not some day. */
const FIRST_MS = 5 * HOUR

export const isDone = (status: string) => status === "resolved" || status === "closed"

/** Waiting for the customer was said by a person, or the last word is ours. No word at all: we owe the first one. */
export function deskTurn(status: string, lastWord: { author: "agent" | "assistant" | "customer" } | null): DeskTurn {
  if (status === "waiting") return "them"
  return lastWord && lastWord.author !== "customer" ? "them" : "us"
}

export function deskTime(item: Pick<DeskItem, "status" | "createdAt" | "slaDueAt">, now: number): { tone: DeskTone; leftMs: number; percent: number } | null {
  if (isDone(item.status)) return { tone: "done", leftMs: 0, percent: 100 }
  if (!item.slaDueAt) return null
  const due = new Date(item.slaDueAt).getTime()
  if (!Number.isFinite(due)) return null
  const leftMs = due - now
  if (leftMs <= 0) return { tone: "bad", leftMs, percent: 100 }
  const whole = Math.max(due - new Date(item.createdAt).getTime(), 1)
  return { tone: leftMs < WARN_MS ? "warn" : "good", leftMs, percent: Math.min(100, Math.max(5, (leftMs / whole) * 100)) }
}

/** The one with the least time first; a request with no deadline after all that have one, the older first. */
export function byUrgency(a: DeskItem, b: DeskItem): number {
  const due = (item: DeskItem) => (item.slaDueAt ? new Date(item.slaDueAt).getTime() : Number.MAX_SAFE_INTEGER)
  return due(a) - due(b) || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
}

const isUrgent = (item: DeskItem) => item.priority === "critical" || item.priority === "urgent"

export function onShelf(item: DeskItem, shelf: DeskShelf, now: number): boolean {
  if (shelf === "done") return isDone(item.status)
  if (isDone(item.status)) return false
  const turn = item.turn ?? "us"
  if (shelf === "them") return turn === "them"
  if (turn !== "us") return false
  if (shelf === "us") return true
  const time = deskTime(item, now)
  return isUrgent(item) || Boolean(time && time.leftMs < FIRST_MS)
}

/** Who waits for our word, the most urgent first: the main thing on the screen is the first of them. */
export const waitingForUs = <T extends DeskItem>(items: readonly T[], now: number): T[] =>
  items.filter((item) => onShelf(item, "us", now)).sort(byUrgency)

/** How many open requests still keep the promised time. One without a deadline breaks nothing. */
export function keptPromise(items: readonly DeskItem[], now: number): { open: number; kept: number } {
  const open = items.filter((item) => !isDone(item.status))
  return { open: open.length, kept: open.filter((item) => deskTime(item, now)?.tone !== "bad").length }
}

/** The customer's way: it came, somebody took it, it was answered, it is solved. */
export function deskStep(item: { status: string; assignedTo?: string | null }, answered: boolean): 0 | 1 | 2 | 3 {
  if (isDone(item.status)) return 3
  if (answered) return 2
  return item.assignedTo ? 1 : 0
}

/** Days, hours and minutes of a stretch: the two biggest parts are enough for a person. */
export function stretch(ms: number): { days: number; hours: number; minutes: number } {
  const minutes = Math.max(1, Math.round(Math.abs(ms) / 60_000))
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  return { days, hours, minutes: days ? 0 : minutes % 60 }
}
