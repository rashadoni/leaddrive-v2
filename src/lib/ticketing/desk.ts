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

/** The hours people really promise: «−» and «+» walk along these. */
export const HOUR_STEPS = [0.25, 0.5, 1, 2, 4, 8, 12, 16, 24, 36, 48, 72, 96, 120, 168, 240, 336, 720] as const

/** The next promise in that direction; a figure of the company's own (1.5 h) steps to its neighbour. */
export function stepHours(hours: number, direction: 1 | -1): number {
  const near = 0.01
  return direction === 1
    ? HOUR_STEPS.find((step) => step > hours + near) ?? hours
    : [...HOUR_STEPS].reverse().find((step) => step < hours - near) ?? hours
}

/** «Written at 10:00» — when it is answered and solved, as a clock and how many days later. */
export function exampleClock(hours: number): { days: number; clock: string } {
  const minutes = 10 * 60 + Math.round(hours * 60)
  const day = minutes % 1440
  return { days: Math.floor(minutes / 1440), clock: `${String(Math.floor(day / 60)).padStart(2, "0")}:${String(day % 60).padStart(2, "0")}` }
}

const PICTURES: ReadonlyArray<[RegExp, string]> = [
  [/deliver|shipping|courier|logist|çatdır|catdir|kuryer|достав|курьер/i, "support/delivery"],
  [/billing|payment|invoice|refund|ödəni|odeni|hesab|оплат|счет|счёт|возврат/i, "modules/finance"],
  [/warrant|zəmanət|zemanet|гарант/i, "documents/certificate"],
  [/repair|service|install|technical|təmir|temir|quraşd|qurasd|servis|texniki|ремонт|сервис|установ|техн/i, "documents/instruction"],
  [/feature|idea|suggest|təklif|teklif|предлож|иде/i, "documents/bonus"],
  [/complain|şikay|sikay|жалоб/i, "documents/reprimand"],
  [/order|product|sifariş|sifaris|məhsul|mehsul|заказ|товар/i, "modules/pos"],
]

/** The picture of a kind of request, by its code or its name; a kind nobody foresaw gets the general one. */
export function kindPicture(...names: Array<string | null | undefined>): string {
  for (const name of names) for (const [word, picture] of PICTURES) if (name && word.test(name)) return picture
  return "modules/omni"
}
