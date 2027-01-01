/**
 * A purchase at the loyalty till (owner 2026-12-07, mockup «Касса делает всё» —
 * «Давай»): the cashier types the bill, may take a promo code and let the customer
 * pay part with points; what the customer paid earns points by the company's rules.
 *
 * Pure rules here; till-purchase-store.ts reads and writes.
 *
 *   • Money is counted in whole cents (qəpik). The bill, less the promo code's
 *     discount, less what the points pay, is what the customer paid — and only
 *     that earns. A point is worth the company's rate (`settings.loyaltyTill
 *     .pointValue`, «1 балл = 0,01 ₼»); without a rate points do not pay at the
 *     till at all, they go to rewards.
 *   • Who works the till: whoever writes loyalty (administrator, manager) and the
 *     Sales role — the cashier of the mockup. Rules, rewards, the rate and promo
 *     codes stay with whoever writes loyalty.
 *   • A purchase is cancelled within 30 minutes, by the cashier who made it or by
 *     an administrator.
 */
import { baseRoleOf } from "@/lib/role-ids"
import { checkPermission, type Role } from "@/lib/permissions"

/** till-guard.ts `isLoyaltyAdmin` — repeated here so this file stays free of node:crypto for the screen. */
const isLoyaltyAdmin = (role: string | null | undefined): boolean => role === "admin" || role === "superadmin"

export const TILL_SETTING = "loyaltyTill"
export const CANCEL_WINDOW_MS = 30 * 60_000
/** A point worth more than this is a typo in the rate. */
export const MAX_POINT_VALUE = 1_000
/** Points a single purchase may name — far past any real balance. */
export const MAX_POINTS_WANTED = 100_000_000

export interface TillMoneySetting {
  /** Money one point pays at the till, in the company's currency, as a decimal string («0.01»), or null. */
  pointValue: string | null
}

export function readTillSetting(settings: unknown): TillMoneySetting {
  const root = settings && typeof settings === "object" && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {}
  const raw = root[TILL_SETTING]
  const stored = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const parsed = parsePointValue(stored.pointValue)
  return { pointValue: parsed === "invalid" ? null : parsed }
}

/**
 * A rate as a person types it — «0,01», «0.01», 0.01 — normalized to «0.01»; null
 * for «no rate» (empty, null); "invalid" for anything else. At most four decimals,
 * more than zero, at most MAX_POINT_VALUE.
 */
export function parsePointValue(value: unknown): string | null | "invalid" {
  if (value === null || value === undefined) return null
  let text: string
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "invalid"
    text = String(value)
  } else if (typeof value === "string") {
    text = value.trim().replace(",", ".")
    if (text === "") return null
  } else {
    return "invalid"
  }
  const match = /^(\d{1,4})(?:\.(\d{1,4}))?$/.exec(text)
  if (!match) return "invalid"
  const units = Number(match[1]) * 10_000 + Number((match[2] ?? "").padEnd(4, "0"))
  if (units <= 0 || units > MAX_POINT_VALUE * 10_000) return "invalid"
  return unitsToText(units)
}

/** «0.01» → 100: a rate in ten-thousandths of the currency, so the money is whole arithmetic. */
export function pointValueUnits(pointValue: string | null): number | null {
  if (!pointValue) return null
  const parsed = parsePointValue(pointValue)
  if (parsed === null || parsed === "invalid") return null
  const [whole, fraction = ""] = parsed.split(".")
  return Number(whole) * 10_000 + Number(fraction.padEnd(4, "0"))
}

function unitsToText(units: number): string {
  const whole = Math.floor(units / 10_000)
  const fraction = String(units % 10_000).padStart(4, "0").replace(/0+$/, "")
  return fraction ? `${whole}.${fraction}` : String(whole)
}

export const toCents = (amount: number): number => Math.round(amount * 100)
export const fromCents = (cents: number): number => cents / 100

/** What N points pay, in cents, at a rate in ten-thousandths. */
export function pointsMoneyCents(points: number, units: number): number {
  return Math.round((points * units) / 100)
}

/** Who works the till: whoever writes loyalty, and the Sales role (the cashier). */
export function mayOperateTill(role: string | null | undefined): boolean {
  if (!role) return false
  if (baseRoleOf(role) === "sales") return true
  return checkPermission(role as Role, "loyalty", "write")
}

/** What a live code confirms when the customer pays with points: exactly this many. */
export function pointsTargetKey(points: number): string {
  return `points:${points}`
}

/** A purchase's request key from the till screen: 8–80 letters, digits, «-» or «_». */
export function readRequestKey(value: unknown): string | null {
  if (typeof value !== "string") return null
  const key = value.trim()
  return /^[A-Za-z0-9_-]{8,80}$/.test(key) ? key : null
}

/** Points the customer wants to pay with: a whole number, 0 when absent; null when not a number. */
export function readPointsWanted(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return 0
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > MAX_POINTS_WANTED) return null
  return value
}

/** A promo code as the cashier typed it: trimmed, without inner spaces, upper-case; null when empty. */
export function readPromoText(value: unknown): string | null {
  if (typeof value !== "string") return null
  // Codes are kept upper-case (promo-codes route): «kofe10» said at the till is KOFE10.
  const text = value.trim().replace(/\s+/g, "").toUpperCase()
  return text ? text.slice(0, 64) : null
}

export interface PriceInput {
  amountCents: number
  /** The promo code's discount, already validated and capped at the bill. */
  promoDiscountCents: number
  /** The company's rate in ten-thousandths, or null: points do not pay at this till. */
  pointValueUnits: number | null
  /** The member's balance. */
  balance: number
  pointsWanted: number
}

export type PointsProblem = "no_rate" | "too_many" | "too_few"

export interface Price {
  amountCents: number
  promoDiscountCents: number
  afterPromoCents: number
  /** The most points this purchase can take: the balance, and no more than what is left to pay. */
  pointsMax: number
  pointsSpent: number
  pointsValueCents: number
  paidCents: number
  /** Why the wanted points were not taken; null when they were (or none were wanted). */
  pointsProblem: PointsProblem | null
}

/**
 * The bill, less the promo code, less what the points pay. Points that cannot be
 * taken as asked are not taken at all — the cashier is told why, nothing is
 * quietly made smaller.
 */
export function priceTill(input: PriceInput): Price {
  const amountCents = Math.max(0, Math.round(input.amountCents))
  const promoDiscountCents = Math.min(amountCents, Math.max(0, Math.round(input.promoDiscountCents)))
  const afterPromoCents = amountCents - promoDiscountCents
  const units = input.pointValueUnits && input.pointValueUnits > 0 ? input.pointValueUnits : null
  const balance = Math.max(0, Math.floor(input.balance))
  const pointsMax = units ? Math.min(balance, Math.floor((afterPromoCents * 100) / units)) : 0
  const wanted = Math.max(0, Math.floor(input.pointsWanted))

  let pointsProblem: PointsProblem | null = null
  let pointsSpent = 0
  let pointsValueCents = 0
  if (wanted > 0) {
    if (!units) pointsProblem = "no_rate"
    else if (wanted > pointsMax) pointsProblem = "too_many"
    else if (pointsMoneyCents(wanted, units) <= 0) pointsProblem = "too_few"
    else {
      pointsSpent = wanted
      pointsValueCents = Math.min(afterPromoCents, pointsMoneyCents(wanted, units))
    }
  }
  return {
    amountCents,
    promoDiscountCents,
    afterPromoCents,
    pointsMax,
    pointsSpent,
    pointsValueCents,
    paidCents: afterPromoCents - pointsValueCents,
    pointsProblem,
  }
}

export type CancelRefusal = "cancelled" | "too_late" | "not_yours"

/** May this person cancel this purchase now? Its cashier or an administrator, within 30 minutes. */
export function cancelRefusal(
  purchase: { createdAt: Date; createdBy: string; cancelledAt: Date | null },
  who: { userId: string; role: string | null | undefined },
  now: Date,
): CancelRefusal | null {
  if (purchase.cancelledAt) return "cancelled"
  if (now.getTime() - purchase.createdAt.getTime() > CANCEL_WINDOW_MS) return "too_late"
  if (purchase.createdBy !== who.userId && !isLoyaltyAdmin(who.role)) return "not_yours"
  return null
}

/** Until when the purchase can still be cancelled. */
export function cancelUntil(createdAt: Date): Date {
  return new Date(createdAt.getTime() + CANCEL_WINDOW_MS)
}

/** The member number on the card is the contact id's last eight characters; the card shows the last four. */
export function cardTail(contactId: string): string {
  return contactId.slice(-4).toUpperCase()
}
