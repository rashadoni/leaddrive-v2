/**
 * What «Söhbət analitikası» remembers for the person who goes through the queue (owner 2026-12-20, «Доделать
 * четыре правки»): which part of the queue they chose, the calls it held in their order, and the call they
 * opened last. With it the address keeps the choice, the call card offers «Növbəti zəng» and its way back
 * leads to the same part of the queue at the same call.
 *
 * It lives in the tab (sessionStorage), never on the server: it is where one person is in a list, not data.
 * A tab that keeps nothing (private mode, storage full) simply has no «next call» — nothing here may throw.
 */
import { isBoardFilter, type BoardFilter } from "@/lib/call-quality/types"

export const INSIGHTS_PATH = "/voip/insights"
export const PERIODS = [1, 7, 30, 90] as const
export const DEFAULT_PERIOD = 7
/** The section's tabs. «people» and «checklist» came with step 2: the operators' table and the company's questions. */
export const INSIGHTS_VIEWS = ["attention", "people", "calls", "checklist", "report"] as const
export type InsightsView = (typeof INSIGHTS_VIEWS)[number]
const isView = (value: unknown): value is InsightsView => typeof value === "string" && (INSIGHTS_VIEWS as readonly string[]).includes(value)

export interface InsightsChoice {
  days: number
  view: InsightsView
  filter: BoardFilter
}

const QUEUE_KEY = "ld:call-quality:queue"
const CHOICE_KEY = "ld:call-quality:choice"
const OPENED_KEY = "ld:call-quality:opened"
/** A call opened longer ago than this is not «where I was» any more. */
const OPENED_FOR_MS = 30 * 60_000
const QUEUE_MAX = 200

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage
  } catch {
    return null
  }
}
function write(key: string, value: unknown) {
  try {
    store()?.setItem(key, JSON.stringify(value))
  } catch {
    // A tab that cannot keep it goes without.
  }
}
function read(key: string): unknown {
  try {
    const raw = store()?.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

/** The choice an address names; anything it does not name, or names wrongly, is the page's default. */
export function choiceFromParams(params: { get(name: string): string | null } | null | undefined): InsightsChoice {
  const days = Number.parseInt(params?.get("days") ?? "", 10)
  const filter = params?.get("filter")
  return {
    days: (PERIODS as readonly number[]).includes(days) ? days : DEFAULT_PERIOD,
    view: isView(params?.get("view")) ? (params?.get("view") as InsightsView) : "attention",
    filter: isBoardFilter(filter) ? filter : "attention",
  }
}

/** The page's address for a choice. A default is left out, so the plain address stays the plain page. */
export function insightsHref(choice: Partial<InsightsChoice>): string {
  const query = new URLSearchParams()
  if (choice.days && choice.days !== DEFAULT_PERIOD && (PERIODS as readonly number[]).includes(choice.days)) query.set("days", String(choice.days))
  if (choice.view && choice.view !== "attention" && isView(choice.view)) query.set("view", choice.view)
  if (choice.filter && choice.filter !== "attention" && isBoardFilter(choice.filter)) query.set("filter", choice.filter)
  const text = query.toString()
  return text ? `${INSIGHTS_PATH}?${text}` : INSIGHTS_PATH
}

/**
 * Keeps the choice in the address without a navigation, and in the tab for the call card's way back.
 * `null` as the state: with a state of its own Next would not see the entry (see CLAUDE.md, side panels).
 */
export function rememberChoice(choice: InsightsChoice) {
  write(CHOICE_KEY, choice)
  try {
    if (typeof window === "undefined" || window.location.pathname !== INSIGHTS_PATH) return
    const href = insightsHref(choice)
    if (`${window.location.pathname}${window.location.search}` !== href) window.history.replaceState(null, "", href)
  } catch {
    // The choice still holds on the screen.
  }
}

/** Where the call card leads back to: the part of the queue the person came from. */
export function rememberedHref(): string {
  const kept = read(CHOICE_KEY) as Partial<InsightsChoice> | null
  if (!kept || typeof kept !== "object") return INSIGHTS_PATH
  return insightsHref(choiceFromParams({ get: (name) => (kept as Record<string, unknown>)[name] === undefined ? null : String((kept as Record<string, unknown>)[name]) }))
}

/** The calls the queue showed, in its order — what «next call» walks through. */
export function rememberQueue(ids: string[]) {
  write(QUEUE_KEY, ids.slice(0, QUEUE_MAX))
}

/** The raw remembered queue, for `useSyncExternalStore`: a string compares by value between renders. */
export function queueSnapshot(): string {
  try {
    return store()?.getItem(QUEUE_KEY) ?? ""
  } catch {
    return ""
  }
}

export interface QueuePlace {
  /** From 1. */
  position: number
  total: number
  previous: string | null
  next: string | null
}

/** Where a call stands in the remembered queue; null for a call that was not opened from it. */
export function placeInQueue(snapshot: string, callId: string): QueuePlace | null {
  let ids: unknown
  try {
    ids = snapshot ? JSON.parse(snapshot) : null
  } catch {
    return null
  }
  if (!Array.isArray(ids)) return null
  const list = ids.filter((id): id is string => typeof id === "string")
  const index = list.indexOf(callId)
  if (index < 0) return null
  return { position: index + 1, total: list.length, previous: list[index - 1] ?? null, next: list[index + 1] ?? null }
}

/** The call card says which call is open, so the queue can bring the person back to it. */
export function noteOpened(callId: string, now = Date.now()) {
  write(OPENED_KEY, { id: callId, at: now })
}

/** The call opened last, once: the queue scrolls to it when the person returns, and then forgets. */
export function takeOpened(now = Date.now()): string | null {
  const kept = read(OPENED_KEY) as { id?: unknown; at?: unknown } | null
  try {
    store()?.removeItem(OPENED_KEY)
  } catch {
    // Nothing to forget.
  }
  if (!kept || typeof kept.id !== "string" || typeof kept.at !== "number") return null
  return now - kept.at <= OPENED_FOR_MS ? kept.id : null
}
