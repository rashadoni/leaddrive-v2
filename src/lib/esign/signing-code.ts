/**
 * The code that confirms a signature (owner 2026-12-01, «Подпись с кодом в
 * WhatsApp»): six digits sent to the signer's own number when they press
 * «sign». Without it, whoever opened the link signed; with it, the signature
 * is tied to the phone the sender named.
 *
 * Pure rules. The routes hold the row lock and the sending; this says what a
 * code is, when another may be sent and whether a typed one is right.
 *
 *   • the code lives 10 minutes;
 *   • five wrong tries spend it — a new one has to be asked for;
 *   • a new one may be asked once a minute, five an hour (each is a paid
 *     WhatsApp message to somebody's phone), and ten in all — then the sender
 *     sends the link again («Напомнить» or «Исправить номер» on the card);
 *   • only an HMAC of the code is stored, bound to the signer it was sent to.
 */
import { createHmac, randomInt, timingSafeEqual } from "node:crypto"

export const SIGNING_CODE_LENGTH = 6
export const SIGNING_CODE_TTL_MS = 10 * 60_000
export const SIGNING_CODE_MAX_ATTEMPTS = 5
export const SIGNING_CODE_RESEND_MS = 60_000
export const SIGNING_CODE_WINDOW_MS = 60 * 60_000
export const SIGNING_CODE_MAX_PER_WINDOW = 5
/**
 * Codes one signer may be sent in all (owner 2026-12-07, finishing the 2026-12-05 audit). Five an hour without an
 * end let whoever holds the link guess on for weeks — 25 tries an hour, 600 a day. The signer who means to sign needs
 * one or two; past ten the page asks for a fresh link, and the sender's «Напомнить» or «Исправить номер» starts the
 * count again.
 */
export const SIGNING_CODE_MAX_TOTAL = 10

/** Has this signer been sent all the codes it may have? */
export const signingCodesSpent = (sentInAll: number) => sentInAll >= SIGNING_CODE_MAX_TOTAL

export function newSigningCode(): string {
  return String(randomInt(0, 10 ** SIGNING_CODE_LENGTH)).padStart(SIGNING_CODE_LENGTH, "0")
}

/** What a person types, cleaned: digits only; null when it is not six of them. */
export function readSigningCode(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null
  const digits = String(value).replace(/\D/g, "")
  return digits.length === SIGNING_CODE_LENGTH ? digits : null
}

export function signingCodeHash(secret: string, signerId: string, code: string): string {
  return createHmac("sha256", secret).update(`esign-code:v1:${signerId}:${code}`).digest("hex")
}

export interface CodeState {
  codeHash: string | null
  codeExpiresAt: Date | null
  codeSentAt: Date | null
  codeAttempts: number
  codeSendCount: number
  codeWindowStartedAt: Date | null
}

export type CodeSendDecision =
  | { ok: true; windowStartedAt: Date; sendCount: number }
  | { ok: false; reason: "too_soon" | "too_many"; retryAfterSeconds: number }

/** May another code go out now? */
export function codeSendDecision(state: CodeState, now: Date): CodeSendDecision {
  if (state.codeSentAt) {
    const since = now.getTime() - state.codeSentAt.getTime()
    if (since < SIGNING_CODE_RESEND_MS) {
      return { ok: false, reason: "too_soon", retryAfterSeconds: Math.ceil((SIGNING_CODE_RESEND_MS - since) / 1000) }
    }
  }
  const windowOpen = state.codeWindowStartedAt && now.getTime() - state.codeWindowStartedAt.getTime() < SIGNING_CODE_WINDOW_MS
  if (!windowOpen) return { ok: true, windowStartedAt: now, sendCount: 1 }
  if (state.codeSendCount >= SIGNING_CODE_MAX_PER_WINDOW) {
    const left = SIGNING_CODE_WINDOW_MS - (now.getTime() - state.codeWindowStartedAt!.getTime())
    return { ok: false, reason: "too_many", retryAfterSeconds: Math.ceil(left / 1000) }
  }
  return { ok: true, windowStartedAt: state.codeWindowStartedAt!, sendCount: state.codeSendCount + 1 }
}

export type CodeCheck =
  | { ok: true }
  /** `none` — no code was sent or it was spent; `locked` — five wrong tries. */
  | { ok: false; reason: "none" | "expired" | "locked" }
  | { ok: false; reason: "wrong"; attemptsLeft: number }

/**
 * Is the typed code the live one? A wrong answer costs a try, and the caller
 * must record it (`codeAttempts + 1`) — also when it was the last.
 */
export function checkSigningCode(state: CodeState, typedHash: string, now: Date): CodeCheck {
  if (!state.codeHash || !state.codeExpiresAt) return { ok: false, reason: "none" }
  if (state.codeAttempts >= SIGNING_CODE_MAX_ATTEMPTS) return { ok: false, reason: "locked" }
  if (state.codeExpiresAt.getTime() <= now.getTime()) return { ok: false, reason: "expired" }
  const stored = Buffer.from(state.codeHash, "utf8")
  const typed = Buffer.from(typedHash, "utf8")
  if (stored.length === typed.length && timingSafeEqual(stored, typed)) return { ok: true }
  return { ok: false, reason: "wrong", attemptsLeft: Math.max(0, SIGNING_CODE_MAX_ATTEMPTS - state.codeAttempts - 1) }
}
