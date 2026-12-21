/**
 * The till purchase on the database (owner 2026-12-07, mockup «Касса делает всё» —
 * «Давай»). Rules are in till-purchase.ts; the code that confirms points is the
 * card's protection from till-guard.ts.
 *
 * Everything here runs inside the caller's tenant context. Inside a transaction
 * every read goes through `tx`: the global client there reaches another
 * connection without the tenant and reads nothing under FORCE RLS.
 */
import { randomUUID } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { organizationTimezone, screenLocale } from "@/lib/ticketing/customer-locale"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { TILL_CANCEL_BACK_REASON, TILL_CANCEL_REASON, TILL_POINTS_REASON } from "@/lib/loyalty/display-text"
import { validatePromoApplication } from "./promo-validator"
import { calculateDiscount } from "./discount-calculator"
import { acquirePromoCodeLock } from "./redemption-helpers"
import { loadActiveTiers, resolveTierFromList, type ActiveTierRow } from "./tier-resolver"
import { seedLanguage, shownTier } from "./seed-texts"
import type { DiscountType, PromoCodeRow, PromoRejectionReason } from "./types"
import { awardAllowed, AWARDS_PER_CARD_PER_DAY, checkRewardCode, rewardCodeHash, type Confirmation } from "./till-guard"
import { lockCodeRow, purchaseAward, staffAwardsToday } from "./till"
import {
  cancelRefusal,
  cancelUntil,
  fromCents,
  pointValueUnits,
  pointsTargetKey,
  priceTill,
  readTillSetting,
  toCents,
  type Price,
} from "./till-purchase"

type Tx = Prisma.TransactionClient
type Client = Tx | typeof prisma

export type PromoQuote =
  | {
      status: "ok"
      id: string
      code: string
      discountCents: number
      discountType: DiscountType
      discountValue: number
      validUntil: Date | null
    }
  | { status: "refused"; code: string; reason: PromoRejectionReason | "not_found"; minOrderAmount: number | null }

/** Is this code good for this customer and this bill? Under the code's row lock when `lock`. */
export async function readPromo(
  client: Client,
  input: { orgId: string; contactId: string; text: string; amountCents: number; currency: string; now: Date; lock: boolean },
): Promise<PromoQuote> {
  const { orgId, contactId, text } = input
  const peek: { id: string } | null = await client.promoCode.findFirst({ where: { organizationId: orgId, code: text }, select: { id: true } })
  if (!peek) return { status: "refused", code: text, reason: "not_found", minOrderAmount: null }
  if (input.lock) await acquirePromoCodeLock(client as Tx, peek.id)
  const row = await client.promoCode.findFirst({ where: { id: peek.id, organizationId: orgId } })
  if (!row) return { status: "refused", code: text, reason: "not_found", minOrderAmount: null }
  const code: PromoCodeRow = {
    id: row.id,
    code: row.code,
    discountType: row.discountType as DiscountType,
    discountValue: decimalToNumber(row.discountValue),
    currency: row.currency,
    minOrderAmount: row.minOrderAmount !== null ? decimalToNumber(row.minOrderAmount) : null,
    usageLimit: row.usageLimit,
    perCustomerLimit: row.perCustomerLimit,
    validFrom: row.validFrom,
    validUntil: row.validUntil,
    isActive: row.isActive,
  }
  const [total, byContact] = await Promise.all([
    client.promoCodeRedemption.count({ where: { organizationId: orgId, promoCodeId: row.id } }),
    client.promoCodeRedemption.count({ where: { organizationId: orgId, promoCodeId: row.id, contactId } }),
  ])
  const subtotal = fromCents(input.amountCents)
  const check = validatePromoApplication({
    code,
    order: { subtotal, currency: input.currency, contactId },
    counts: { total, byContact },
    asOf: input.now,
  })
  if (!check.ok) return { status: "refused", code: row.code, reason: check.reason, minOrderAmount: code.minOrderAmount }
  const discount = calculateDiscount({ code, subtotal })
  if (discount.amount <= 0) return { status: "refused", code: row.code, reason: "malformed_code", minOrderAmount: null }
  return {
    status: "ok",
    id: row.id,
    code: row.code,
    discountCents: toCents(discount.amount),
    discountType: code.discountType,
    discountValue: code.discountValue,
    validUntil: row.validUntil,
  }
}

export interface TillAccount {
  id: string | null
  points: number
  lifetimePoints: number
  tier: string | null
}

export interface TillEarn {
  points: number
  ruleName: string | null
  base: number
  multiplier: number
  source: string
}

export interface TillPlan {
  currency: string
  pointValue: string | null
  account: TillAccount
  promo: PromoQuote | null
  price: Price
  earn: TillEarn
}

export interface PlanInput {
  orgId: string
  contactId: string
  amountCents: number
  promoText: string | null
  pointsWanted: number
  now: Date
}

/**
 * What this purchase comes to — the same function the screen's summary and the
 * write both call, so what the cashier was shown is what is written.
 */
export async function planTillPurchase(input: PlanInput): Promise<TillPlan> {
  const { orgId, contactId } = input
  const [organization, currency, accountRow]: [{ settings: unknown } | null, string, TillAccount | null] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    resolveOrgDefaultCurrency(orgId),
    prisma.loyaltyAccount.findFirst({
      where: { organizationId: orgId, contactId },
      select: { id: true, points: true, lifetimePoints: true, tier: true },
    }),
  ])
  const account: TillAccount = accountRow ?? { id: null, points: 0, lifetimePoints: 0, tier: null }
  const { pointValue } = readTillSetting(organization?.settings)
  const promo = input.promoText
    ? await readPromo(prisma, { orgId, contactId, text: input.promoText, amountCents: input.amountCents, currency, now: input.now, lock: false })
    : null
  const price = priceTill({
    amountCents: input.amountCents,
    promoDiscountCents: promo?.status === "ok" ? promo.discountCents : 0,
    pointValueUnits: pointValueUnits(pointValue),
    balance: account.points,
    pointsWanted: input.pointsWanted,
  })
  return { currency, pointValue, account, promo, price, earn: await earnFor(orgId, account.tier, price.paidCents) }
}

async function earnFor(orgId: string, tier: string | null, paidCents: number): Promise<TillEarn> {
  if (paidCents <= 0) return { points: 0, ruleName: null, base: 0, multiplier: 1, source: "nothing_paid" }
  const suggestion = await purchaseAward(orgId, tier, fromCents(paidCents))
  return {
    points: suggestion.source === "no_rule" ? 0 : Math.max(0, suggestion.points),
    ruleName: suggestion.ruleName,
    base: suggestion.base,
    multiplier: suggestion.multiplier,
    source: suggestion.source,
  }
}

export interface PurchaseView {
  id: string
  contactId: string
  amount: number
  currency: string
  promoCode: string | null
  promoDiscount: number
  pointsSpent: number
  pointsValue: number
  paidAmount: number
  pointsEarned: number
  confirmation: string | null
  createdAt: Date
  cancelUntil: Date
  cancelledAt: Date | null
}

const PURCHASE_SELECT = {
  id: true,
  contactId: true,
  amount: true,
  currency: true,
  promoCodeText: true,
  promoDiscount: true,
  pointsSpent: true,
  pointsValue: true,
  paidAmount: true,
  pointsEarned: true,
  confirmation: true,
  createdAt: true,
  cancelledAt: true,
} as const

type PurchaseRow = {
  id: string
  contactId: string
  amount: unknown
  currency: string
  promoCodeText: string | null
  promoDiscount: unknown
  pointsSpent: number
  pointsValue: unknown
  paidAmount: unknown
  pointsEarned: number
  confirmation: string | null
  createdAt: Date
  cancelledAt: Date | null
}

function viewOf(row: PurchaseRow): PurchaseView {
  return {
    id: row.id,
    contactId: row.contactId,
    amount: decimalToNumber(row.amount),
    currency: row.currency,
    promoCode: row.promoCodeText,
    promoDiscount: decimalToNumber(row.promoDiscount),
    pointsSpent: row.pointsSpent,
    pointsValue: decimalToNumber(row.pointsValue),
    paidAmount: decimalToNumber(row.paidAmount),
    pointsEarned: row.pointsEarned,
    confirmation: row.confirmation,
    createdAt: row.createdAt,
    cancelUntil: cancelUntil(row.createdAt),
    cancelledAt: row.cancelledAt,
  }
}

export type CommitRefusal =
  | { refused: "PLAN_CHANGED" }
  | { refused: "AWARD_LIMIT"; awardsToday: number }
  | { refused: "NOTHING_TO_RECORD" }
  | { refused: "PROMO_REFUSED"; promo: PromoQuote }
  | { refused: "POINTS_REFUSED"; problem: string; pointsMax: number }
  | { refused: "CODE"; reason: "none" | "expired" | "locked" }
  | { refused: "CODE_WRONG"; attemptsLeft: number }

export type CommitOutcome =
  | { done: true; repeated: boolean; purchase: PurchaseView; balance: number; tier: string | null; tierChanged: boolean }
  | ({ done: false } & CommitRefusal)

export interface CommitInput extends PlanInput {
  userId: string
  role: string
  requestKey: string
  /** How a payment with points is confirmed; null when no points are paid. */
  confirmation: Confirmation | null
  /** The six digits the customer named, when `confirmation` is `code`. */
  typedCode: string | null
  codeSecret: string | null
}

/** A refusal that rolls the transaction back: nothing it did is kept. */
class Refused extends Error {
  constructor(readonly outcome: CommitOutcome) {
    super("till purchase refused")
  }
}
/** The twin a tap found after waiting for the member's lock: answered as the twin, nothing of this one kept. */
class Twin extends Error {
  constructor(readonly row: PurchaseRow) {
    super("till purchase repeated")
  }
}

async function repeatOf(client: Client, orgId: string, requestKey: string): Promise<PurchaseRow | null> {
  return client.loyaltyTillPurchase.findFirst({ where: { organizationId: orgId, requestKey }, select: PURCHASE_SELECT })
}

async function repeatedOutcome(row: PurchaseRow, orgId: string): Promise<CommitOutcome> {
  const account: { points: number; tier: string | null } | null = await prisma.loyaltyAccount.findFirst({
    where: { organizationId: orgId, contactId: row.contactId },
    select: { points: true, tier: true },
  })
  return { done: true, repeated: true, purchase: viewOf(row), balance: account?.points ?? 0, tier: account?.tier ?? null, tierChanged: false }
}

/**
 * Record the purchase: one transaction on the locked member (and, when points pay,
 * the member's code row first — the order the reward hand-over takes them in).
 * A second request with the same key answers the first purchase.
 */
export async function commitTillPurchase(input: CommitInput): Promise<CommitOutcome> {
  const { orgId, contactId, userId, requestKey, now } = input
  const earlier = await repeatOf(prisma, orgId, requestKey)
  if (earlier) return repeatedOutcome(earlier, orgId)

  const plan = await planTillPurchase(input)
  if (plan.promo?.status === "refused") return { done: false, refused: "PROMO_REFUSED", promo: plan.promo }
  if (plan.price.pointsProblem) return { done: false, refused: "POINTS_REFUSED", problem: plan.price.pointsProblem, pointsMax: plan.price.pointsMax }
  if (plan.earn.points <= 0 && plan.price.pointsSpent === 0 && plan.promo === null) return { done: false, refused: "NOTHING_TO_RECORD" }
  const tiers: ActiveTierRow[] = await loadActiveTiers(prisma, orgId)
  const units = pointValueUnits(plan.pointValue)
  const spent = plan.price.pointsSpent
  const earned = plan.earn.points

  try {
    return await prisma.$transaction(async (tx: Tx): Promise<CommitOutcome> => {
      // The code row first, then the member — as the reward hand-over locks them.
      const code = spent > 0 && input.confirmation === "code" && plan.account.id ? await lockCodeRow(tx, orgId, plan.account.id) : null

      await tx.loyaltyAccount.createMany({
        data: [{ organizationId: orgId, contactId, points: 0, lifetimePoints: 0, tier: null }],
        skipDuplicates: true,
      })
      const locked = await tx.$queryRaw<Array<{ id: string; points: number; lifetimePoints: number; tier: string | null }>>`
        SELECT "id", "points", "lifetimePoints", "tier" FROM "loyalty_accounts"
        WHERE "organizationId" = ${orgId} AND "contactId" = ${contactId} FOR UPDATE
      `
      const account = locked[0]
      // A tap that waited behind its twin answers what the twin recorded.
      const twin = await repeatOf(tx, orgId, requestKey)
      if (twin) throw new Twin(twin)

      if (spent > 0 && input.confirmation === "code" && !code) throw new Refused({ done: false, refused: "CODE", reason: "none" })
      if (code) {
        const key = pointsTargetKey(spent)
        const check = checkRewardCode(code, key, rewardCodeHash(input.codeSecret!, code.id, key, input.typedCode!), now)
        if (!check.ok) {
          if (check.reason === "wrong") {
            await tx.loyaltyTillCode.updateMany({ where: { id: code.id, organizationId: orgId }, data: { codeAttempts: { increment: 1 } } })
            return { done: false, refused: "CODE_WRONG", attemptsLeft: check.attemptsLeft }
          }
          throw new Refused({ done: false, refused: "CODE", reason: check.reason })
        }
      }

      const promo = input.promoText
        ? await readPromo(tx, { orgId, contactId, text: input.promoText, amountCents: input.amountCents, currency: plan.currency, now, lock: true })
        : null
      if (promo?.status === "refused") throw new Refused({ done: false, refused: "PROMO_REFUSED", promo })
      const price = priceTill({
        amountCents: input.amountCents,
        promoDiscountCents: promo?.status === "ok" ? promo.discountCents : 0,
        pointValueUnits: units,
        balance: account.points,
        pointsWanted: input.pointsWanted,
      })
      if (price.pointsProblem) throw new Refused({ done: false, refused: "POINTS_REFUSED", problem: price.pointsProblem, pointsMax: price.pointsMax })
      // Points are worked out from the paid amount at the member's tier: either moved, the cashier asks again.
      if (price.paidCents !== plan.price.paidCents || price.pointsSpent !== spent || account.tier !== plan.account.tier) {
        throw new Refused({ done: false, refused: "PLAN_CHANGED" })
      }

      if (earned > 0) {
        // The card's daily limit, on the snapshot this write is compared against.
        const awardsToday = await staffAwardsToday(orgId, account.id, now, tx)
        if (!awardAllowed(awardsToday, input.role)) throw new Refused({ done: false, refused: "AWARD_LIMIT", awardsToday })
      }

      const purchaseId = randomUUID()
      let spendId: string | null = null
      let earnId: string | null = null
      if (spent > 0) {
        const row = await tx.loyaltyTransaction.create({
          data: {
            organizationId: orgId,
            loyaltyAccountId: account.id,
            type: "redeem",
            delta: -spent,
            lifetimeDelta: 0,
            reason: TILL_POINTS_REASON,
            createdBy: userId,
          },
          select: { id: true },
        })
        spendId = row.id
      }
      if (earned > 0) {
        const row = await tx.loyaltyTransaction.create({
          data: {
            organizationId: orgId,
            loyaltyAccountId: account.id,
            type: "earn",
            delta: earned,
            lifetimeDelta: earned,
            reason: "POS purchase",
            createdBy: userId,
            purchaseAmount: fromCents(price.paidCents),
            purchaseCurrency: plan.currency,
          },
          select: { id: true },
        })
        earnId = row.id
      }
      let promoRedemptionId: string | null = null
      if (promo?.status === "ok") {
        const row = await tx.promoCodeRedemption.create({
          data: {
            organizationId: orgId,
            promoCodeId: promo.id,
            contactId,
            referenceId: purchaseId,
            referenceType: "order",
            discountApplied: fromCents(price.promoDiscountCents),
            currency: plan.currency,
          },
          select: { id: true },
        })
        promoRedemptionId = row.id
      }

      const lifetime = account.lifetimePoints + earned
      const resolved = resolveTierFromList(tiers, lifetime)
      const tierChanged = earned > 0 && resolved.tier !== account.tier
      if (spent > 0 || earned > 0) {
        await tx.loyaltyAccount.updateMany({
          where: { id: account.id, organizationId: orgId },
          data: {
            points: { increment: earned - spent },
            lifetimePoints: { increment: earned },
            ...(tierChanged ? { tier: resolved.tier, tierUpgradedAt: now } : {}),
          },
        })
      }
      const created = await tx.loyaltyTillPurchase.create({
        data: {
          id: purchaseId,
          organizationId: orgId,
          loyaltyAccountId: account.id,
          contactId,
          requestKey,
          amount: fromCents(price.amountCents),
          currency: plan.currency,
          promoCodeId: promo?.status === "ok" ? promo.id : null,
          promoCodeText: promo?.status === "ok" ? promo.code : null,
          promoDiscount: fromCents(price.promoDiscountCents),
          promoRedemptionId,
          pointsSpent: spent,
          pointsValue: fromCents(price.pointsValueCents),
          paidAmount: fromCents(price.paidCents),
          pointsEarned: earned,
          earnTransactionId: earnId,
          spendTransactionId: spendId,
          confirmation: spent > 0 ? input.confirmation : null,
          createdBy: userId,
          createdAt: now,
        },
        select: PURCHASE_SELECT,
      })
      // A checked code confirmed this one purchase.
      if (code) {
        await tx.loyaltyTillCode.updateMany({ where: { id: code.id, organizationId: orgId }, data: { codeHash: null, codeExpiresAt: null, target: null } })
      }
      return {
        done: true,
        repeated: false,
        purchase: viewOf(created),
        balance: account.points + earned - spent,
        tier: tierChanged ? resolved.tier : account.tier,
        tierChanged,
      }
    })
  } catch (error) {
    if (error instanceof Refused) return error.outcome
    if (error instanceof Twin) return repeatedOutcome(error.row, orgId)
    // Two taps that met at the unique key: the second answers the first.
    const again = await repeatOf(prisma, orgId, requestKey).catch(() => null)
    if (again) return repeatedOutcome(again, orgId)
    throw error
  }
}

export type CancelOutcome =
  | { done: true; purchase: PurchaseView; balance: number }
  | { done: false; refused: "NOT_FOUND" | "CANCELLED" | "TOO_LATE" | "NOT_YOURS" }
  | { done: false; refused: "POINTS_SPENT"; missing: number }

/**
 * Cancel a purchase: the points it spent go back, the points it earned go out,
 * the promo code's use is given back. The row stays and says who cancelled it.
 * Lifetime points stay — the database keeps them monotonic — so the daily limit
 * and the tier still see the cancelled earn.
 */
export async function cancelTillPurchase(input: { orgId: string; userId: string; role: string; purchaseId: string; now: Date }): Promise<CancelOutcome> {
  const { orgId, userId, now } = input
  return prisma.$transaction(async (tx: Tx): Promise<CancelOutcome> => {
    const rows = await tx.$queryRaw<
      Array<{ id: string; loyaltyAccountId: string; createdBy: string; createdAt: Date; cancelledAt: Date | null; pointsSpent: number; pointsEarned: number; promoRedemptionId: string | null }>
    >`
      SELECT "id", "loyaltyAccountId", "createdBy", "createdAt", "cancelledAt", "pointsSpent", "pointsEarned", "promoRedemptionId"
      FROM "loyalty_till_purchases"
      WHERE "id" = ${input.purchaseId} AND "organizationId" = ${orgId} FOR UPDATE
    `
    const purchase = rows[0]
    if (!purchase) return { done: false, refused: "NOT_FOUND" }
    const refusal = cancelRefusal(purchase, { userId, role: input.role }, now)
    if (refusal) return { done: false, refused: refusal.toUpperCase() as "CANCELLED" | "TOO_LATE" | "NOT_YOURS" }

    const accounts = await tx.$queryRaw<Array<{ id: string; points: number }>>`
      SELECT "id", "points" FROM "loyalty_accounts" WHERE "id" = ${purchase.loyaltyAccountId} AND "organizationId" = ${orgId} FOR UPDATE
    `
    const account = accounts[0]
    const after = account.points + purchase.pointsSpent - purchase.pointsEarned
    if (after < 0) return { done: false, refused: "POINTS_SPENT", missing: -after }

    if (purchase.pointsSpent > 0) {
      await tx.loyaltyTransaction.create({
        data: {
          organizationId: orgId,
          loyaltyAccountId: account.id,
          type: "adjustment_credit",
          delta: purchase.pointsSpent,
          lifetimeDelta: 0,
          reason: TILL_CANCEL_BACK_REASON,
          createdBy: userId,
        },
      })
    }
    if (purchase.pointsEarned > 0) {
      await tx.loyaltyTransaction.create({
        data: {
          organizationId: orgId,
          loyaltyAccountId: account.id,
          type: "adjustment_debit",
          delta: -purchase.pointsEarned,
          lifetimeDelta: 0,
          reason: TILL_CANCEL_REASON,
          createdBy: userId,
        },
      })
    }
    if (purchase.pointsSpent !== purchase.pointsEarned) {
      await tx.loyaltyAccount.updateMany({
        where: { id: account.id, organizationId: orgId },
        data: { points: { increment: purchase.pointsSpent - purchase.pointsEarned } },
      })
    }
    if (purchase.promoRedemptionId) {
      await tx.promoCodeRedemption.deleteMany({ where: { id: purchase.promoRedemptionId, organizationId: orgId } })
    }
    const updated = await tx.loyaltyTillPurchase.update({
      where: { id: purchase.id },
      data: { cancelledAt: now, cancelledBy: userId, promoRedemptionId: null },
      select: PURCHASE_SELECT,
    })
    return { done: true, purchase: viewOf(updated), balance: after }
  })
}

/* ─── What happened at the till ─────────────────────────────────────── */

export interface TillOperation {
  kind: "purchase" | "reward"
  id: string
  at: Date
  contactId: string
  customer: string
  cashier: string
  cashierId: string | null
  /** purchase */
  amount?: number
  paidAmount?: number
  currency?: string
  promoCode?: string | null
  promoDiscount?: number
  pointsSpent?: number
  pointsEarned?: number
  cancelledAt?: Date | null
  cancelledBy?: string | null
  cancelUntil?: Date
  /** reward */
  rewardName?: string
  confirmation?: string | null
}

/** Local midnight of `now` in the company's time zone, as an instant. */
export function startOfDayIn(now: Date, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(now)
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? 0)
  const wall = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"))
  const offset = wall - Math.floor(now.getTime() / 1000) * 1000
  return new Date(Date.UTC(part("year"), part("month") - 1, part("day")) - offset)
}

export const TILL_OPERATION_PERIODS = [1, 7, 30] as const

/**
 * Purchases (cancelled ones too) and rewards handed over at the till since the
 * start of the company's day (`days` = 1) or the last `days` days, newest first.
 */
export async function tillOperations(orgId: string, days: number, now: Date, limit = 100): Promise<{ since: Date; operations: TillOperation[] }> {
  const organization: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const timeZone = organizationTimezone(organization?.settings) || "Asia/Baku"
  const since = days <= 1 ? startOfDayIn(now, timeZone) : new Date(now.getTime() - days * 86_400_000)
  const [purchases, rewards]: [
    Array<PurchaseRow & { createdBy: string; cancelledBy: string | null }>,
    Array<{ id: string; contactId: string; issuedAt: Date | null; issuedBy: string | null; pointsSpent: number; confirmation: string | null; reward: { name: string } }>,
  ] = await Promise.all([
    prisma.loyaltyTillPurchase.findMany({
      where: { organizationId: orgId, createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: { ...PURCHASE_SELECT, createdBy: true, cancelledBy: true },
    }),
    prisma.loyaltyRedemption.findMany({
      where: { organizationId: orgId, status: "fulfilled", issuedAt: { gte: since } },
      orderBy: { issuedAt: "desc" },
      take: limit,
      select: { id: true, contactId: true, issuedAt: true, issuedBy: true, pointsSpent: true, confirmation: true, reward: { select: { name: true } } },
    }),
  ])
  const contactIds = [...new Set([...purchases.map((row) => row.contactId), ...rewards.map((row) => row.contactId)])]
  const staffIds = [
    ...new Set([
      ...purchases.flatMap((row) => [row.createdBy, row.cancelledBy].filter((id): id is string => Boolean(id))),
      ...rewards.map((row) => row.issuedBy).filter((id): id is string => Boolean(id)),
    ]),
  ]
  const [contacts, staff]: [Array<{ id: string; fullName: string | null }>, Array<{ id: string; name: string | null; email: string }>] = await Promise.all([
    contactIds.length ? prisma.contact.findMany({ where: { organizationId: orgId, id: { in: contactIds } }, select: { id: true, fullName: true } }) : [],
    staffIds.length ? prisma.user.findMany({ where: { organizationId: orgId, id: { in: staffIds } }, select: { id: true, name: true, email: true } }) : [],
  ])
  const customer = new Map(contacts.map((row) => [row.id, row.fullName || "—"]))
  const person = new Map(staff.map((row) => [row.id, row.name || row.email]))

  const operations: TillOperation[] = [
    ...purchases.map((row): TillOperation => {
      const view = viewOf(row)
      return {
        kind: "purchase",
        id: row.id,
        at: row.createdAt,
        contactId: row.contactId,
        customer: customer.get(row.contactId) ?? "—",
        cashier: person.get(row.createdBy) ?? "—",
        cashierId: row.createdBy,
        amount: view.amount,
        paidAmount: view.paidAmount,
        currency: view.currency,
        promoCode: view.promoCode,
        promoDiscount: view.promoDiscount,
        pointsSpent: view.pointsSpent,
        pointsEarned: view.pointsEarned,
        cancelledAt: row.cancelledAt,
        cancelledBy: row.cancelledBy ? person.get(row.cancelledBy) ?? "—" : null,
        cancelUntil: view.cancelUntil,
      }
    }),
    ...rewards.map((row): TillOperation => ({
      kind: "reward",
      id: row.id,
      at: row.issuedAt!,
      contactId: row.contactId,
      customer: customer.get(row.contactId) ?? "—",
      cashier: row.issuedBy ? person.get(row.issuedBy) ?? "—" : "—",
      cashierId: row.issuedBy,
      rewardName: row.reward.name,
      pointsSpent: row.pointsSpent,
      confirmation: row.confirmation,
    })),
  ]
  operations.sort((a, b) => b.at.getTime() - a.at.getTime())
  return { since, operations: operations.slice(0, limit) }
}

export { AWARDS_PER_CARD_PER_DAY }

/* ─── The customer at the till ──────────────────────────────────────── */

/** A cancelled till purchase's earn is not a visit. */
export const NOT_A_CANCELLED_PURCHASE = {
  OR: [{ tillPurchaseEarn: { is: null } }, { tillPurchaseEarn: { is: { cancelledAt: null } } }],
} as const

export interface TillMemberCard {
  /** Last four of the member number — what the card shows (•••• D2XA). */
  cardTail: string
  /** Masked; null when the customer has none, or this person may not see customers' phones. */
  phone: string | null
  tierName: string | null
  tierMultiplier: number
  nextTier: { name: string; pointsToGo: number } | null
  lastVisitAt: Date | null
  /** Money one point pays at the till, or null: no «Оплатить баллами». */
  pointValue: string | null
  currency: string
}

export async function tillMemberCard(
  orgId: string,
  member: { contactId: string; accountId: string | null; tier: string | null; lifetimePoints: number; maskedPhone: string | null },
  /** The cashier's screen language (`NEXT_LOCALE`); the organization's when absent. */
  screen?: string | null,
): Promise<TillMemberCard> {
  const [tiers, lastVisit, organization, currency]: [
    Array<{ code: string; name: string; description: string | null; minLifetimePoints: number; multiplier: unknown }>,
    { createdAt: Date } | null,
    { settings: unknown } | null,
    string,
  ] = await Promise.all([
    prisma.loyaltyTier.findMany({
      where: { organizationId: orgId, isActive: true },
      orderBy: [{ minLifetimePoints: "asc" }, { code: "asc" }],
      select: { code: true, name: true, description: true, minLifetimePoints: true, multiplier: true },
    }),
    member.accountId
      ? prisma.loyaltyTransaction.findFirst({
          where: {
            organizationId: orgId,
            loyaltyAccountId: member.accountId,
            type: "earn",
            referenceId: null,
            createdBy: { not: null },
            ...NOT_A_CANCELLED_PURCHASE,
          },
          orderBy: { createdAt: "desc" },
          select: { createdAt: true },
        })
      : null,
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    resolveOrgDefaultCurrency(orgId),
  ])
  const language = seedLanguage(screenLocale(screen, organization?.settings))
  const current = tiers.find((tier) => tier.code === member.tier) ?? null
  const next = tiers.find((tier) => tier.minLifetimePoints > member.lifetimePoints) ?? null
  return {
    cardTail: member.contactId.slice(-4).toUpperCase(),
    phone: member.maskedPhone,
    tierName: current ? shownTier(current, language).name : null,
    tierMultiplier: current ? decimalToNumber(current.multiplier) : 1,
    nextTier: next ? { name: shownTier(next, language).name, pointsToGo: next.minLifetimePoints - member.lifetimePoints } : null,
    lastVisitAt: lastVisit?.createdAt ?? null,
    pointValue: readTillSetting(organization?.settings).pointValue,
    currency,
  }
}
