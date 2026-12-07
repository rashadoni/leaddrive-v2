/**
 * What the till purchase routes read from a request and say back — one place,
 * so the quote and the write read the same body the same way (owner 2026-12-07,
 * «Касса делает всё»).
 */
import { readPurchaseAmount } from "./till-guard"
import { readPointsWanted, readPromoText, toCents } from "./till-purchase"
import type { PromoQuote, TillPlan } from "./till-purchase-store"

export interface TillPurchaseBody {
  contactId: string
  amountCents: number
  promoText: string | null
  pointsWanted: number
}

export function readTillPurchaseBody(body: unknown): TillPurchaseBody | { error: string; code: string } {
  const record = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
  const contactId = typeof record.contactId === "string" ? record.contactId.trim() : ""
  if (!contactId) return { error: "`contactId` is required", code: "CONTACT_REQUIRED" }
  const amount = readPurchaseAmount(record.amount)
  if (amount === null) return { error: "`amount` — a positive amount with at most two decimals", code: "BAD_AMOUNT" }
  const pointsWanted = readPointsWanted(record.pointsToSpend)
  if (pointsWanted === null) return { error: "`pointsToSpend` — a whole number of points", code: "BAD_POINTS" }
  return { contactId, amountCents: toCents(amount), promoText: readPromoText(record.promoCode), pointsWanted }
}

export function promoJson(promo: PromoQuote | null) {
  if (!promo) return null
  if (promo.status === "ok") {
    return {
      status: "ok" as const,
      code: promo.code,
      discount: promo.discountCents / 100,
      discountType: promo.discountType,
      discountValue: promo.discountValue,
      validUntil: promo.validUntil,
    }
  }
  return { status: "refused" as const, code: promo.code, reason: promo.reason, minOrderAmount: promo.minOrderAmount }
}

export function planJson(plan: TillPlan) {
  const { price } = plan
  return {
    currency: plan.currency,
    pointValue: plan.pointValue,
    balance: plan.account.points,
    amount: price.amountCents / 100,
    promo: promoJson(plan.promo),
    promoDiscount: price.promoDiscountCents / 100,
    pointsMax: price.pointsMax,
    pointsSpent: price.pointsSpent,
    pointsValue: price.pointsValueCents / 100,
    pointsProblem: price.pointsProblem,
    pay: price.paidCents / 100,
    earn: plan.earn,
  }
}
