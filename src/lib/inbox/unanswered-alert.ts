/**
 * «Клиент без ответа N минут» — the rules (owner 2026-12-22, plan docs/module-plans/ai-agent-sales-gaps.md,
 * step 1: «Давай так»).
 *
 * A customer wrote, nobody answered for N minutes — the head of sales is told. Until now the inbox
 * only showed it to whoever opened the screen («Cavab gözləyir», first-reply analytics); the one job
 * that escalates by the clock (`sla-escalation`) reads tickets.
 *
 * Pure: the settings as stored and as sent, what counts as an answer, when a waiting episode begins,
 * and which notices one person gets from what came due in one pass. The pass over the database is
 * `unanswered-alert-run.ts`; the screen (step 2) reads the same settings functions.
 *
 * What an answer is:
 *   • a person's message — typed in the CRM, in the platform's own app, or an AI draft a person
 *     approved — always;
 *   • the AI's own reply — when the organization says so (`aiCounts`, the default), and never the
 *     reply in which the AI handed the customer to a person (`metadata.escalated`);
 *   • a canned automatic message — a keyword rule, an away text, a follow-up nudge — never: it was
 *     written before the customer asked.
 * A send that failed answered nobody.
 */

export const UNANSWERED_SETTINGS_KEY = "inboxUnansweredAlert"

export const MINUTES_MIN = 2
export const MINUTES_MAX = 120
export const MINUTES_DEFAULT = 10
export const SECOND_AFTER_MIN = 5
export const SECOND_AFTER_MAX = 240
export const SECOND_AFTER_DEFAULT = 20
export const PEOPLE_MAX = 20
/** More than this many customers due for one person in one pass are one notice, not a storm. */
export const SEPARATE_NOTICES_MAX = 3
/** A wait that began longer ago than this is not announced: it is old news, and it is in the list. */
export const EPISODE_MAX_AGE_MS = 96 * 60 * 60 * 1000

export type UnansweredAlertSettings = {
  enabled: boolean
  /** When it was last switched on (ISO). A message written before it is never announced. */
  enabledAt: string | null
  minutes: number
  /** The people told first. Empty — the organization's managers and administrators. */
  people: string[]
  /** Besides the bell: a push to the phone (and the employee bot, for whoever linked Telegram). */
  push: boolean
  onlyBusinessHours: boolean
  /** One more notice, once, to another person when the first brought no answer. */
  second: { afterMinutes: number; userId: string } | null
  /** The AI's own reply stops the clock. */
  aiCounts: boolean
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null

const whole = (value: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof value === "number" ? value : Number.NaN
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback
}

const ids = (value: unknown): string[] =>
  Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === "string" && id.trim().length > 0).map((id) => id.trim()))].slice(0, PEOPLE_MAX)
    : []

/** The organization's setting as stored in `Organization.settings`. Nothing stored — switched off. */
export function readUnansweredAlertSettings(settings: unknown): UnansweredAlertSettings {
  const stored = record(record(settings)?.[UNANSWERED_SETTINGS_KEY]) ?? {}
  const second = record(stored.second)
  const secondUser = typeof second?.userId === "string" ? second.userId.trim() : ""
  const enabledAt = typeof stored.enabledAt === "string" && !Number.isNaN(Date.parse(stored.enabledAt)) ? stored.enabledAt : null
  return {
    enabled: stored.enabled === true,
    enabledAt,
    minutes: whole(stored.minutes, MINUTES_MIN, MINUTES_MAX, MINUTES_DEFAULT),
    people: ids(stored.people),
    push: stored.push !== false,
    onlyBusinessHours: stored.onlyBusinessHours !== false,
    second: second && secondUser
      ? { afterMinutes: whole(second.afterMinutes, SECOND_AFTER_MIN, SECOND_AFTER_MAX, SECOND_AFTER_DEFAULT), userId: secondUser }
      : null,
    aiCounts: stored.aiCounts !== false,
  }
}

export type UnansweredInputProblem = { field: "enabled" | "minutes" | "people" | "push" | "onlyBusinessHours" | "second" | "aiCounts"; problem: string }

/**
 * What an administrator sent, checked. Only the keys that were sent change; the rest stay as stored.
 * `enabledAt` is the server's: it moves to `now` each time the alert goes from off to on, so a
 * customer who was already waiting is not announced the minute somebody presses the switch.
 */
export function mergeUnansweredAlertInput(
  current: UnansweredAlertSettings,
  body: unknown,
  now: Date,
): { ok: true; value: UnansweredAlertSettings } | { ok: false; error: UnansweredInputProblem } {
  const sent = record(body)
  if (!sent) return { ok: false, error: { field: "enabled", problem: "body" } }
  const next: UnansweredAlertSettings = { ...current, people: [...current.people], second: current.second ? { ...current.second } : null }
  const refuse = (field: UnansweredInputProblem["field"], problem: string) => ({ ok: false as const, error: { field, problem } })

  for (const key of ["enabled", "push", "onlyBusinessHours", "aiCounts"] as const) {
    if (!(key in sent)) continue
    if (typeof sent[key] !== "boolean") return refuse(key, "boolean")
    next[key] = sent[key] as boolean
  }
  if ("minutes" in sent) {
    const minutes = sent.minutes
    if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < MINUTES_MIN || minutes > MINUTES_MAX) return refuse("minutes", "range")
    next.minutes = minutes
  }
  if ("people" in sent) {
    if (!Array.isArray(sent.people) || sent.people.some((id) => typeof id !== "string" || !id.trim())) return refuse("people", "list")
    if (new Set(sent.people).size > PEOPLE_MAX) return refuse("people", "too_many")
    next.people = ids(sent.people)
  }
  if ("second" in sent) {
    if (sent.second === null) next.second = null
    else {
      const second = record(sent.second)
      const userId = typeof second?.userId === "string" ? second.userId.trim() : ""
      const after = second?.afterMinutes
      if (!second || !userId) return refuse("second", "person")
      if (typeof after !== "number" || !Number.isInteger(after) || after < SECOND_AFTER_MIN || after > SECOND_AFTER_MAX) return refuse("second", "range")
      next.second = { afterMinutes: after, userId }
    }
  }
  if (next.enabled && !current.enabled) next.enabledAt = now.toISOString()
  return { ok: true, value: next }
}

/* ── What an answer is ── */

export type AlertMessage = {
  id: string
  direction: string
  body: string | null
  status: string | null
  messageType?: string | null
  metadata: unknown
  createdAt: Date
  historyImportedAt?: Date | null
}

export type OutboundKind = "person" | "ai" | "ai_handoff" | "canned"

/** Who an outbound message is from, for the clock. Null — it is not an outbound that reached anybody. */
export function outboundKind(message: Pick<AlertMessage, "direction" | "status" | "metadata">): OutboundKind | null {
  if (message.direction !== "outbound" || message.status === "failed") return null
  const meta = record(message.metadata) ?? {}
  // A draft the AI wrote and a person sent, edited or not, is that person's answer.
  if (meta.aiDraftApproved === true && typeof meta.approvedBy === "string" && meta.approvedBy) return "person"
  const byAi = meta.aiAutoReply === true || meta.aiGenerated === true || meta.authorType === "ai" || meta.bookingAgent === true
  if (byAi) return meta.escalated === true ? "ai_handoff" : "ai"
  // A payment reminder answers nobody either (src/lib/invoices/whatsapp).
  if (meta.autoReply === true || meta.followUp === true || meta.invoiceReminder) return "canned"
  return "person"
}

/** A customer message that is a live turn: not imported history, not a public comment, not a stale re-read. */
function liveInbound(message: AlertMessage): boolean {
  if (message.direction !== "inbound") return false
  if (message.historyImportedAt) return false
  const meta = record(message.metadata) ?? {}
  if (meta.historyImport === true) return false
  if (record(meta.igComment)) return false
  if (meta.chatwootPollingAutomationSuppressed === "source-too-old") return false
  return true
}

const AZ_FOLD: Record<string, string> = { ə: "e", ı: "i", ö: "o", ü: "u", ş: "s", ç: "c", ğ: "g" }
/** Lower case without Azerbaijani diacritics: «Təşəkkür» and «tesekkur» are one word. */
const fold = (text: string): string =>
  text.replace(/İ/g, "i").toLowerCase().replace(/i̇/g, "i").replace(/[əıöüşçğ]/g, (letter) => AZ_FOLD[letter] ?? letter)

/** Thanks, «got it», goodbye — said after an answer, they ask for nothing. Not «yes»: that answers us. */
const CLOSING_WORDS = new Set([
  // az
  "tesekkur", "tesekkurler", "edirem", "sag", "sagol", "sagolun", "ol", "olun", "cox", "minnetdaram",
  "aydindir", "anladim", "helelik", "goruserik", "salamat", "qalin",
  // ru
  "спасибо", "спс", "благодарю", "большое", "огромное", "понятно", "понял", "поняла", "ясно", "до", "свидания", "пока",
  // en
  "thanks", "thank", "you", "thx", "understood", "got", "it", "bye", "goodbye", "cheers",
  // everywhere
  "ok", "okay", "okey", "ок", "окей",
])

/**
 * A short thank-you or goodbye, or a lone emoji. Only ever true for a text message of at most four
 * words; anything with a question mark asks something.
 */
export function isClosingMessage(message: Pick<AlertMessage, "body" | "messageType">): boolean {
  if (message.messageType && message.messageType !== "text") return false
  const text = (message.body ?? "").trim()
  if (!text || text.includes("?")) return false
  const words = fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (words.length === 0) return /\p{Extended_Pictographic}/u.test(text)
  return words.length <= 4 && words.every((word) => CLOSING_WORDS.has(word))
}

export type WaitingEpisode = { messageId: string; since: Date }

/**
 * The customer message that waits for an answer, and since when: the first live customer message
 * after the last answer. Null — nobody waits.
 *
 * `messages` are one conversation's, oldest first. A message written before `since` (the moment the
 * alert was switched on) starts no episode. A thank-you after an answer that asked nothing starts
 * none either — but after our own question even «ok» is the customer's turn, and we owe the next one.
 */
export function waitingEpisode(messages: readonly AlertMessage[], opts: { aiCounts: boolean; since: Date | null }): WaitingEpisode | null {
  let waiting: WaitingEpisode | null = null
  /** The last answer's own words, while nothing has come in after it that needs one. */
  let lastAnswer: string | null = null
  for (const message of messages) {
    const kind = outboundKind(message)
    if (kind) {
      if (kind === "person" || (kind === "ai" && opts.aiCounts)) {
        waiting = null
        lastAnswer = message.body ?? ""
      }
      continue
    }
    if (!liveInbound(message)) continue
    if (waiting) continue
    if (opts.since && message.createdAt.getTime() < opts.since.getTime()) continue
    if (lastAnswer !== null && !lastAnswer.includes("?") && isClosingMessage(message)) continue
    waiting = { messageId: message.id, since: message.createdAt }
  }
  return waiting
}

/* ── When a notice is due ── */

export type AlertStamp = { messageId: string | null; level: number | null; at: Date | null }

/**
 * Which rung is due now: 1 — the first notice, 2 — the second person, 0 — nothing.
 * The second rung counts from the moment the first notice actually went out, not from the customer's
 * message: a customer who wrote at night is first announced in the morning, and the second person is
 * not told a minute later that «the first notice brought no answer».
 */
export function dueLevel(episode: WaitingEpisode, stamp: AlertStamp, settings: UnansweredAlertSettings, now: Date): 0 | 1 | 2 {
  const waited = now.getTime() - episode.since.getTime()
  if (waited > EPISODE_MAX_AGE_MS) return 0
  const told = stamp.messageId === episode.messageId ? stamp.level ?? 0 : 0
  if (told === 0) return waited >= settings.minutes * 60_000 ? 1 : 0
  if (told === 1 && settings.second && stamp.at) {
    return now.getTime() - stamp.at.getTime() >= settings.second.afterMinutes * 60_000 ? 2 : 0
  }
  return 0
}

/** Whole minutes the customer has waited, as the notice says them. */
export function waitedMinutes(episode: WaitingEpisode, now: Date): number {
  return Math.max(1, Math.floor((now.getTime() - episode.since.getTime()) / 60_000))
}

/* ── What one person is told ── */

export type DueConversation = {
  conversationId: string
  messageId: string
  channelConfigId: string | null
  minutes: number
  /** It came due while the company was closed, and is announced now that it opened. */
  offHours: boolean
}

export type PersonNotice<T extends DueConversation = DueConversation> =
  | { type: "one"; item: T }
  | { type: "many"; items: T[] }
  | { type: "off_hours"; items: T[] }

/**
 * The first-rung notices one person gets from what came due in one pass: those that waited through
 * closed hours are one line («while you were closed, 7 customers wrote»), and more than
 * SEPARATE_NOTICES_MAX of the rest are one line too.
 */
export function noticesForPerson<T extends DueConversation>(items: readonly T[]): PersonNotice<T>[] {
  const night = items.filter((item) => item.offHours)
  const day = items.filter((item) => !item.offHours)
  const notices: PersonNotice<T>[] = []
  if (night.length >= 2) notices.push({ type: "off_hours", items: night })
  else day.push(...night)
  if (day.length > SEPARATE_NOTICES_MAX) notices.push({ type: "many", items: day })
  else for (const item of day) notices.push({ type: "one", item })
  return notices
}

/** How far back the minute pass looks for conversations: what can newly come due on either rung. */
export function narrowWindowMs(settings: UnansweredAlertSettings): number {
  return (settings.minutes + (settings.second?.afterMinutes ?? 0) + 10) * 60_000
}
