/**
 * What keeps a loyalty card from being abused at the till (owner 2026-12-06,
 * mockup «Защита карты» — «Давай»).
 *
 * Pure rules; the routes hold the row locks and the sending.
 *
 *   • A reward is handed over only after the customer names the code sent to
 *     THEIR WhatsApp — the cashier does not know it, a stranger with somebody's
 *     phone number or a screenshot of their QR does not get it. One company
 *     setting, on unless turned off: `settings.loyaltyGuard.rewardCode`.
 *   • The code lives five minutes; five wrong tries spend it. Another may be
 *     asked once a minute, five an hour — per member, whoever asks.
 *   • No code can reach the customer (no phone, no WhatsApp, the sender is
 *     down) — only an administrator hands the reward over, and it is recorded
 *     as such.
 *   • Earning needs no code: nobody is hurt by extra points and the queue does
 *     not grow. Instead a card is credited at most five times in 24 hours by
 *     the staff; past that only an administrator credits it.
 *   • Points typed by hand (not computed from a purchase) — administrator
 *     only, with a reason.
 */
import { createHmac } from "node:crypto"
import {
  checkSigningCode,
  codeSendDecision,
  newSigningCode,
  readSigningCode,
  type CodeCheck,
  type CodeSendDecision,
  type CodeState,
} from "@/lib/esign/signing-code"

export const LOYALTY_GUARD_SETTING = "loyaltyGuard"
export const REWARD_CODE_TTL_MS = 5 * 60_000
/** Staff credits one card may take in 24 hours before only an administrator may credit it. */
export const AWARDS_PER_CARD_PER_DAY = 5
export const AWARD_WINDOW_MS = 24 * 60 * 60_000
/** A single purchase larger than this is a typo, not a purchase. */
export const MAX_PURCHASE_AMOUNT = 1_000_000

export interface LoyaltyGuardSetting {
  /** «Код клиента при выдаче награды». */
  rewardCode: boolean
}

export function readLoyaltyGuardSetting(settings: unknown): LoyaltyGuardSetting {
  const root = settings && typeof settings === "object" && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {}
  const raw = root[LOYALTY_GUARD_SETTING]
  const stored = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  // On unless the company turned it off: a missing value protects.
  return { rewardCode: stored.rewardCode !== false }
}

/** Who may do what only an administrator may: credit by hand, hand over without a code, cancel a claim. */
export function isLoyaltyAdmin(role: string | null | undefined): boolean {
  return role === "admin" || role === "superadmin"
}

/**
 * What a live code confirms. A code asked for one reward does not hand over
 * another; a code asked for paying 200 points pays exactly 200 (owner
 * 2026-12-07, «Касса делает всё»: paying part of a purchase with points spends
 * the member's points just as a reward does).
 */
export type TillTarget =
  | { kind: "reward"; rewardId: string }
  | { kind: "waiting"; redemptionId: string }
  | { kind: "points"; points: number }

export function tillTargetKey(target: TillTarget): string {
  if (target.kind === "points") return `points:${target.points}`
  return target.kind === "reward" ? `reward:${target.rewardId}` : `waiting:${target.redemptionId}`
}

/** `{ rewardId }`, `{ redemptionId }` or `{ pointsPayment }` from a request body — exactly one of them. */
export function readTillTarget(
  body: { rewardId?: unknown; redemptionId?: unknown; pointsPayment?: unknown } | null | undefined,
): TillTarget | null {
  const rewardId = typeof body?.rewardId === "string" ? body.rewardId.trim() : ""
  const redemptionId = typeof body?.redemptionId === "string" ? body.redemptionId.trim() : ""
  const named = body?.pointsPayment !== undefined && body?.pointsPayment !== null
  const points = typeof body?.pointsPayment === "number" && Number.isInteger(body.pointsPayment) && body.pointsPayment > 0 ? body.pointsPayment : null
  if (named) return points !== null && !rewardId && !redemptionId ? { kind: "points", points } : null
  if (rewardId && !redemptionId) return { kind: "reward", rewardId }
  if (redemptionId && !rewardId) return { kind: "waiting", redemptionId }
  return null
}

export function rewardCodeSecret(env: Partial<Record<string, string | undefined>> = process.env): string | null {
  return env.NEXTAUTH_SECRET || env.AUTH_SECRET || null
}

/** Bound to the member's code row and to what it confirms. */
export function rewardCodeHash(secret: string, codeRowId: string, target: string, code: string): string {
  return createHmac("sha256", secret).update(`loyalty-till-code:v1:${codeRowId}:${target}:${code}`).digest("hex")
}

export const newRewardCode = newSigningCode
export const readRewardCode = readSigningCode
export type { CodeState, CodeCheck, CodeSendDecision }

/** May another code go to this member now? One a minute, five an hour. */
export function rewardCodeSendDecision(state: CodeState, now: Date): CodeSendDecision {
  return codeSendDecision(state, now)
}

/**
 * Is the typed code the live one FOR THIS TARGET? A code asked for another
 * reward reads as «no code», and costs no try.
 */
export function checkRewardCode(
  state: CodeState & { target: string | null },
  target: string,
  typedHash: string,
  now: Date,
): CodeCheck {
  if (state.target !== target) return { ok: false, reason: "none" }
  return checkSigningCode(state, typedHash, now)
}

/** A purchase amount from a request body: a positive number with at most two decimals, or null. */
export function readPurchaseAmount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null
  if (value <= 0 || value > MAX_PURCHASE_AMOUNT) return null
  const rounded = Math.round(value * 100) / 100
  return Math.abs(rounded - value) < 1e-9 ? rounded : null
}

/** May this person credit the card once more today? */
export function awardAllowed(staffAwardsInWindow: number, role: string | null | undefined): boolean {
  return staffAwardsInWindow < AWARDS_PER_CARD_PER_DAY || isLoyaltyAdmin(role)
}

/** How a hand-over is recorded. */
export type Confirmation = "code" | "admin" | "off"
