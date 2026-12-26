/**
 * How fast a WhatsApp campaign goes out, and what stops it (owner, 2026-12-26: «проверка перед отправкой… порции по
 * дням и остановка при падении качества»).
 *
 * Meta counts how many DIFFERENT people a business writes to first in a moving 24 hours (250 for a new business, 2 000
 * once it is verified, then more), and rates the number by what the recipients do with the messages. Both rules live
 * here as pure functions: the check before the send, the send, the dispatcher and the screen read the same ones.
 *
 * What a started campaign keeps is `Campaign.flowData.whatsappPace`, written by the server alone: a started campaign
 * takes no edits of `flowData`, and the start overwrites whatever a draft carried under that name.
 */

export const DAY_MS = 24 * 60 * 60 * 1000
/** Part of Meta's limit a campaign takes by itself; the rest stays for the company's other first messages. */
const LIMIT_SHARE = 0.8
/** A number Meta already marks down, whose limit could not be read. */
const CAUTIOUS_PER_DAY = 200
const UNLIMITED_PER_DAY = 50_000

export type NumberQuality = "GREEN" | "YELLOW" | "RED"
export type NumberLimit = number | "unlimited"
export type NumberHealth = { quality: NumberQuality | null; limit: NumberLimit | null }

export type PauseReason =
  | "quality_dropped"
  | "quality_red"
  | "spam_limit"
  | "policy_block"
  | "account_locked"
  | "template_paused"
  | "template_disabled"

export type WhatsAppPace = {
  /** People a day; null — everybody at once. */
  perDay: number | null
  /** The number's quality when the campaign started (or was resumed): a fall is measured from it. */
  quality: NumberQuality | null
  /** Who confirmed that these people agreed to get messages. */
  consentBy?: string | null
  pausedAt?: string | null
  reason?: PauseReason | null
}

export function readQuality(value: unknown): NumberQuality | null {
  const word = typeof value === "string" ? value.trim().toUpperCase() : ""
  return word === "GREEN" || word === "YELLOW" || word === "RED" ? word : null
}

/** Meta's tier word: `TIER_250`, `TIER_2K`, `TIER_100K`, `TIER_UNLIMITED`. An unknown word is «not known», never zero. */
export function readLimit(value: unknown): NumberLimit | null {
  const word = typeof value === "string" ? value.trim().toUpperCase() : ""
  if (word === "TIER_UNLIMITED") return "unlimited"
  const match = word.match(/^TIER_(\d+)(K?)$/)
  const number = match ? Number(match[1]) * (match[2] ? 1000 : 1) : 0
  return number > 0 ? number : null
}

export function suggestedPerDay({ quality, limit }: NumberHealth): number | null {
  if (limit === null) return quality === "YELLOW" ? CAUTIOUS_PER_DAY : null
  const full = limit === "unlimited" ? UNLIMITED_PER_DAY : Math.max(1, Math.floor(limit * LIMIT_SHARE))
  return quality === "YELLOW" ? Math.max(1, Math.floor(full / 2)) : full
}

export type PaceRefusal = { code: "WHATSAPP_QUALITY_RED" | "WHATSAPP_OVER_LIMIT"; error: string; limit?: number }

export const QUALITY_RED: PaceRefusal = {
  code: "WHATSAPP_QUALITY_RED",
  error: "Meta rates this number's quality as low. Sending now could get it restricted; nothing was sent.",
}

/**
 * `requested`: a number — people a day; null — «all at once»; undefined — nobody was asked (a scheduled campaign, an
 * API client): the campaign is split only when it does not fit into what is sensible for the number.
 * `used` — people this number's campaigns already wrote to in the last 24 hours.
 */
export function choosePace(input: { requested?: number | null; people: number; used: number; health: NumberHealth }): { perDay: number | null } | { refusal: PaceRefusal } {
  const { requested, people, used, health } = input
  if (health.quality === "RED") return { refusal: QUALITY_RED }
  const limit = typeof health.limit === "number" ? health.limit : null
  const over = (max: number): { refusal: PaceRefusal } => ({
    refusal: { code: "WHATSAPP_OVER_LIMIT", limit: max, error: `Meta lets this number write first to ${max} different people in 24 hours. Send in daily portions; nothing was sent.` },
  })
  if (typeof requested === "number") return limit !== null && requested > limit ? over(limit) : { perDay: requested }
  if (requested === null) return limit !== null && people + used > limit ? over(limit) : { perDay: null }
  const suggested = suggestedPerDay(health)
  return { perDay: suggested !== null && people + used > suggested ? suggested : null }
}

/** Which day (0 — today) the n-th person's message goes, when `used` people of today's portion are already taken. */
export function portionDay(index: number, perDay: number | null, used: number): number {
  return perDay === null ? 0 : Math.floor((index + Math.min(Math.max(0, used), perDay)) / perDay)
}

/** Days the whole campaign takes. */
export function daysNeeded(people: number, perDay: number | null, used: number): number {
  return people <= 0 ? 0 : portionDay(people - 1, perDay, used) + 1
}

/** A quality that could not be read stops nothing: a hiccup at Meta is not a complaint. */
export function qualityStop(start: NumberQuality | null, now: NumberQuality | null): PauseReason | null {
  if (now === "RED") return "quality_red"
  if (now === "YELLOW" && start !== "YELLOW" && start !== "RED") return "quality_dropped"
  return null
}

/** Meta's refusals that concern the number or the template, not the recipient: the next message would get the same. */
const STOP_CODES: Record<string, PauseReason> = {
  "131048": "spam_limit",
  "368": "policy_block",
  "131031": "account_locked",
  "132015": "template_paused",
  "132016": "template_disabled",
}

export function stopReasonOf(code: unknown): PauseReason | null {
  return STOP_CODES[String(code ?? "").replace(/^meta_/, "")] ?? null
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

export function readPace(flowData: unknown): WhatsAppPace | null {
  const pace = record(flowData).whatsappPace
  if (!pace || typeof pace !== "object") return null
  const stored = record(pace)
  return {
    perDay: typeof stored.perDay === "number" && stored.perDay > 0 ? stored.perDay : null,
    quality: readQuality(stored.quality),
    consentBy: typeof stored.consentBy === "string" ? stored.consentBy : null,
    pausedAt: typeof stored.pausedAt === "string" ? stored.pausedAt : null,
    reason: typeof stored.reason === "string" ? (stored.reason as PauseReason) : null,
  }
}

export function withPace(flowData: unknown, pace: WhatsAppPace): Record<string, unknown> {
  return { ...record(flowData), whatsappPace: pace }
}
