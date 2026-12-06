/**
 * The customer makes their own card (owner 2026-12-06, mockup «Клиент получает
 * карту сам» — «Давай»).
 *
 * The company prints one QR — its join link, `/k/join/<token>` — at the till
 * and posts it where its customers are. The customer writes a name and a
 * WhatsApp number, names the code sent to that number, and the card opens.
 *
 * Pure rules; self-join-store.ts holds the row lock and the writes.
 *
 *   • The link is a signature over the organization and nothing else is
 *     stored: `<orgId>.<mac>`. It works only while the company's one switch is
 *     on (`settings.loyaltyJoin.enabled`, off until an administrator turns it
 *     on), so turning the switch off retires every printed QR.
 *   • The number is confirmed by a code sent to it: nobody makes a card on a
 *     number that is not theirs, and nobody collects the welcome gift on
 *     made-up numbers. The code rules are the signing code's — six digits, ten
 *     minutes, five wrong tries, one a minute and five an hour per number.
 *   • One number — one card. A number that already has a card gets that card
 *     back (this is also how a customer who lost the link finds it), and the
 *     gift is given once.
 *   • Every code is a paid message, so a company's link sends at most
 *     `JOIN_CODES_PER_ORG_PER_HOUR` an hour, whoever asks.
 *   • The number is not kept beside the code: the code row holds an HMAC of it.
 */
import { createHmac, timingSafeEqual } from "node:crypto"
import {
  SIGNING_CODE_TTL_MS,
  checkSigningCode,
  codeSendDecision,
  newSigningCode,
  readSigningCode,
  type CodeCheck,
  type CodeSendDecision,
  type CodeState,
} from "@/lib/esign/signing-code"
import { publicAppBase } from "./card-link"

export const LOYALTY_JOIN_SETTING = "loyaltyJoin"
export const JOIN_CODE_TTL_MS = SIGNING_CODE_TTL_MS
export { JOIN_CODES_PER_ORG_PER_HOUR, JOIN_ORG_WINDOW_MS, JOIN_ROW_KEPT_MS } from "./self-join-limits"

const LINK_CONTEXT = "loyalty-join:v1"
const MAC_BYTES = 16
const ID = /^[A-Za-z0-9_-]{6,64}$/

type Env = Partial<Record<string, string | undefined>>

export interface LoyaltyJoinSetting {
  /** «Клиент получает карту сам». */
  enabled: boolean
}

export function readLoyaltyJoinSetting(settings: unknown): LoyaltyJoinSetting {
  const root = settings && typeof settings === "object" && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {}
  const raw = root[LOYALTY_JOIN_SETTING]
  const stored = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  // Off until turned on: the link creates customers and sends paid messages.
  return { enabled: stored.enabled === true }
}

export function joinSecret(env: Env = process.env): string | null {
  const value = env.NEXTAUTH_SECRET || env.AUTH_SECRET
  return value && value.length >= 16 ? value : null
}

function linkMac(organizationId: string, key: string): string {
  return createHmac("sha256", key).update(`${LINK_CONTEXT}\n${organizationId}`).digest().subarray(0, MAC_BYTES).toString("base64url")
}

/** The company's join token, or null when the server has no secret. */
export function joinToken(organizationId: string, env: Env = process.env): string | null {
  const key = joinSecret(env)
  if (!key || !ID.test(organizationId)) return null
  return `${organizationId}.${linkMac(organizationId, key)}`
}

export function joinUrl(token: string, env: Env = process.env): string {
  return `${publicAppBase(env)}/k/join/${token}`
}

/** The organization a presented join token was signed for, or null. */
export function readJoinToken(token: unknown, env: Env = process.env): string | null {
  const key = joinSecret(env)
  if (!key || typeof token !== "string" || token.length > 120) return null
  const parts = token.split(".")
  if (parts.length !== 2 || !ID.test(parts[0])) return null
  const expected = Buffer.from(linkMac(parts[0], key))
  const presented = Buffer.from(parts[1])
  return expected.length === presented.length && timingSafeEqual(expected, presented) ? parts[0] : null
}

/** What the code row is found by: the number, never stored as itself. */
export function joinPhoneKey(secret: string, organizationId: string, phone: string): string {
  return createHmac("sha256", secret).update(`loyalty-join-phone:v1:${organizationId}:${phone}`).digest("hex")
}

/** Bound to the code row, which is one organization's one number. */
export function joinCodeHash(secret: string, codeRowId: string, code: string): string {
  return createHmac("sha256", secret).update(`loyalty-join-code:v1:${codeRowId}:${code}`).digest("hex")
}

export const newJoinCode = newSigningCode
export const readJoinCode = readSigningCode
export type { CodeState, CodeCheck, CodeSendDecision }

export function joinCodeSendDecision(state: CodeState, now: Date): CodeSendDecision {
  return codeSendDecision(state, now)
}

export function checkJoinCode(state: CodeState, typedHash: string, now: Date): CodeCheck {
  return checkSigningCode(state, typedHash, now)
}

/**
 * The name a customer wrote: 2–80 characters with a letter in it, spaces
 * collapsed. Anything that is not a name on a card — markup, a link, control
 * characters — is refused, not cleaned: the name is shown to the staff.
 */
export function readJoinName(value: unknown): string | null {
  if (typeof value !== "string") return null
  const name = value.replace(/\s+/g, " ").trim()
  if (name.length < 2 || name.length > 80) return null
  if (/[\u0000-\u001f\u007f<>{}[\]\\|@#$%^*=+~`"]/.test(name)) return null
  if (/https?:|www\.|\/\//i.test(name)) return null
  return /\p{L}/u.test(name) ? name : null
}

export type JoinLocale = "az" | "ru" | "en"

export function readJoinLocale(value: unknown): JoinLocale | null {
  return value === "az" || value === "ru" || value === "en" ? value : null
}

/** The last nine digits a number is compared by — the till's own rule. */
export function phoneTail(phone: string): string {
  return phone.replace(/\D/g, "").slice(-9)
}
