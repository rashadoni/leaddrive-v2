/**
 * The till's server side (owner 2026-12-06, mockup «Касса» and «Защита карты»
 * — «Давай»): what the company's policy is, how many points a purchase earns,
 * and the one transaction that hands a reward over.
 *
 * Rules are in till-guard.ts; this file reads and writes. Everything here runs
 * inside the caller's tenant context (withRlsAuth / runWithTenant).
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { normalizeEarnRuleRow, normalizeTierRow } from "@/lib/prisma-decimal"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { signerCountryCode, signerPhone } from "@/lib/esign/signer-contact"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { redeemPoints } from "./points-engine"
import { suggestPosAward, type PosSuggestion } from "./ux"
import { readTillSetting } from "./till-purchase"
import type { PreviewEarnRule, PreviewTier } from "./preview"
import {
  AWARD_WINDOW_MS,
  readLoyaltyGuardSetting,
  type Confirmation,
  type LoyaltyGuardSetting,
  type TillTarget,
} from "./till-guard"

type Tx = Prisma.TransactionClient

export interface TillPolicy {
  guard: LoyaltyGuardSetting
  /** Money one point pays at the till («0.01»), or null — points pay only for rewards. */
  pointValue: string | null
  locale: string
  /** Country code a local number is read with («050…» → +994 on Baku time), or null. */
  country: string | null
}

export async function tillPolicy(orgId: string): Promise<TillPolicy> {
  const organization: { settings: unknown } | null = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { settings: true },
  })
  return {
    guard: readLoyaltyGuardSetting(organization?.settings),
    pointValue: readTillSetting(organization?.settings).pointValue,
    locale: organizationLocale(organization?.settings),
    country: signerCountryCode(organizationTimezone(organization?.settings)),
  }
}

/** The number a member's code goes to, as WhatsApp takes it, or null. */
export function memberCodePhone(phone: string | null | undefined, country: string | null): string | null {
  return signerPhone(phone ?? null, country)
}

/**
 * Points a purchase earns — by the same function, on the same rules and tiers,
 * that the till screen shows the cashier, so what was shown is what is written.
 */
export async function purchaseAward(orgId: string, memberTier: string | null, amount: number): Promise<PosSuggestion & { currency: string }> {
  const [ruleRows, tierRows, currency] = await Promise.all([
    prisma.loyaltyEarnRule.findMany({
      where: { organizationId: orgId },
      orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
    }),
    prisma.loyaltyTier.findMany({
      where: { organizationId: orgId },
      orderBy: [{ minLifetimePoints: "asc" }, { code: "asc" }],
    }),
    resolveOrgDefaultCurrency(orgId),
  ])
  const rules = ruleRows.map((row: (typeof ruleRows)[number]) => normalizeEarnRuleRow(row)) as unknown as PreviewEarnRule[]
  const tiers = tierRows.map((row: (typeof tierRows)[number]) => normalizeTierRow(row)) as unknown as PreviewTier[]
  return { ...suggestPosAward({ amount, currency, memberTier, rules, tiers }), currency }
}

/**
 * Credits the staff gave this card in the last 24 hours. Automatic earns (an
 * invoice paid, a deal won) carry a `referenceId` and are not the staff's doing.
 */
export async function staffAwardsToday(orgId: string, accountId: string, now: Date, client: Tx | typeof prisma = prisma): Promise<number> {
  return client.loyaltyTransaction.count({
    where: {
      organizationId: orgId,
      loyaltyAccountId: accountId,
      type: "earn",
      referenceId: null,
      createdBy: { not: null },
      createdAt: { gte: new Date(now.getTime() - AWARD_WINDOW_MS) },
    },
  })
}

export interface RewardRow {
  id: string
  name: string
  description: string | null
  pointsCost: number
  stockLimit: number | null
  isActive: boolean
}

/** Claims that take from a reward's stock: everything not cancelled. */
export function rewardClaimsUsed(client: Tx | typeof prisma, orgId: string, rewardId: string): Promise<number> {
  return client.loyaltyRedemption.count({
    where: { organizationId: orgId, loyaltyRewardId: rewardId, status: { not: "cancelled" } },
  })
}

export type ClaimOutcome =
  | { ok: true; redemptionId: string; rewardName: string; pointsSpent: number; points: number }
  | { ok: false; reason: "no_account" | "reward_gone" | "sold_out" | "not_waiting" }
  | { ok: false; reason: "insufficient"; available: number; needed: number }

export interface ClaimInput {
  orgId: string
  contactId: string
  /**
   * `till` — the reward is handed over now (`issuedBy` and `confirmation`
   * required); `portal` — the member claims it themselves and it waits for the
   * till.
   */
  origin: "till" | "portal"
  issuedBy?: string
  confirmation?: Confirmation
  now: Date
}

/**
 * Spend the member's points on a reward — inside the caller's transaction, on
 * the locked account and reward rows, so two claims never both pass the
 * balance or the stock.
 */
export async function claimReward(tx: Tx, rewardId: string, input: ClaimInput): Promise<ClaimOutcome> {
  const { orgId, contactId } = input
  const accounts = await tx.$queryRaw<Array<{ id: string; points: number; lifetimePoints: number }>>`
    SELECT "id", "points", "lifetimePoints" FROM "loyalty_accounts"
    WHERE "organizationId" = ${orgId} AND "contactId" = ${contactId} FOR UPDATE
  `
  const account = accounts[0]
  if (!account) return { ok: false, reason: "no_account" }

  const rewards = await tx.$queryRaw<RewardRow[]>`
    SELECT "id", "name", "description", "pointsCost", "stockLimit", "isActive" FROM "loyalty_rewards"
    WHERE "id" = ${rewardId} AND "organizationId" = ${orgId} FOR UPDATE
  `
  const reward = rewards[0]
  if (!reward || !reward.isActive) return { ok: false, reason: "reward_gone" }
  if (reward.stockLimit !== null && (await rewardClaimsUsed(tx, orgId, reward.id)) >= reward.stockLimit) {
    return { ok: false, reason: "sold_out" }
  }

  const result = redeemPoints({ current: { points: account.points, lifetimePoints: account.lifetimePoints }, points: reward.pointsCost })
  if (!result.ok) return { ok: false, reason: "insufficient", available: account.points, needed: reward.pointsCost }

  await tx.loyaltyAccount.updateMany({
    where: { id: account.id, organizationId: orgId },
    data: { points: { increment: result.delta } },
  })
  const movement = await tx.loyaltyTransaction.create({
    data: {
      organizationId: orgId,
      loyaltyAccountId: account.id,
      type: result.type,
      delta: result.delta,
      lifetimeDelta: result.lifetimeDelta,
      reason: `Redeemed: ${reward.name}`.slice(0, 500),
      createdBy: input.origin === "till" ? input.issuedBy ?? null : null,
    },
    select: { id: true },
  })
  const handedOver = input.origin === "till"
  const redemption = await tx.loyaltyRedemption.create({
    data: {
      organizationId: orgId,
      contactId,
      loyaltyRewardId: reward.id,
      pointsSpent: reward.pointsCost,
      status: handedOver ? "fulfilled" : "pending",
      origin: input.origin,
      transactionId: movement.id,
      ...(handedOver ? { issuedBy: input.issuedBy!, issuedAt: input.now, confirmation: input.confirmation! } : {}),
    },
    select: { id: true },
  })
  return { ok: true, redemptionId: redemption.id, rewardName: reward.name, pointsSpent: reward.pointsCost, points: result.next.points }
}

/** Hand over a reward the member claimed in the portal: the points are already spent. */
export async function handOverWaiting(
  tx: Tx,
  redemptionId: string,
  input: { orgId: string; contactId: string; issuedBy: string; confirmation: Confirmation; now: Date },
): Promise<ClaimOutcome> {
  const rows = await tx.$queryRaw<Array<{ id: string; status: string; pointsSpent: number; loyaltyRewardId: string }>>`
    SELECT "id", "status", "pointsSpent", "loyaltyRewardId" FROM "loyalty_redemptions"
    WHERE "id" = ${redemptionId} AND "organizationId" = ${input.orgId} AND "contactId" = ${input.contactId} FOR UPDATE
  `
  const row = rows[0]
  if (!row || row.status !== "pending") return { ok: false, reason: "not_waiting" }
  await tx.loyaltyRedemption.updateMany({
    where: { id: row.id, organizationId: input.orgId, status: "pending" },
    data: { status: "fulfilled", issuedBy: input.issuedBy, issuedAt: input.now, confirmation: input.confirmation },
  })
  const [reward, account]: [{ name: string } | null, { points: number } | null] = await Promise.all([
    tx.loyaltyReward.findFirst({ where: { id: row.loyaltyRewardId, organizationId: input.orgId }, select: { name: true } }),
    tx.loyaltyAccount.findFirst({ where: { organizationId: input.orgId, contactId: input.contactId }, select: { points: true } }),
  ])
  return { ok: true, redemptionId: row.id, rewardName: reward?.name ?? "", pointsSpent: row.pointsSpent, points: account?.points ?? 0 }
}

/** Is this target something the member could be handed right now? Read before a code is sent. */
export async function targetProblem(
  orgId: string,
  contactId: string,
  target: TillTarget,
): Promise<null | "no_account" | "reward_gone" | "sold_out" | "not_waiting" | "no_rate" | { reason: "insufficient"; available: number; needed: number }> {
  if (target.kind === "points") {
    const [account, organization]: [{ points: number } | null, { settings: unknown } | null] = await Promise.all([
      prisma.loyaltyAccount.findFirst({ where: { organizationId: orgId, contactId }, select: { points: true } }),
      prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    ])
    if (!account) return "no_account"
    if (!readTillSetting(organization?.settings).pointValue) return "no_rate"
    if (account.points < target.points) return { reason: "insufficient", available: account.points, needed: target.points }
    return null
  }
  if (target.kind === "waiting") {
    const waiting = await prisma.loyaltyRedemption.findFirst({
      where: { id: target.redemptionId, organizationId: orgId, contactId, status: "pending" },
      select: { id: true },
    })
    return waiting ? null : "not_waiting"
  }
  const [account, reward]: [{ points: number } | null, RewardRow | null] = await Promise.all([
    prisma.loyaltyAccount.findFirst({ where: { organizationId: orgId, contactId }, select: { points: true } }),
    prisma.loyaltyReward.findFirst({
      where: { id: target.rewardId, organizationId: orgId },
      select: { id: true, name: true, description: true, pointsCost: true, stockLimit: true, isActive: true },
    }),
  ])
  if (!account) return "no_account"
  if (!reward || !reward.isActive) return "reward_gone"
  if (reward.stockLimit !== null && (await rewardClaimsUsed(prisma, orgId, reward.id)) >= reward.stockLimit) return "sold_out"
  if (account.points < reward.pointsCost) return { reason: "insufficient", available: account.points, needed: reward.pointsCost }
  return null
}

export interface CodeRow {
  id: string
  target: string | null
  codeHash: string | null
  codeExpiresAt: Date | null
  codeSentAt: Date | null
  codeAttempts: number
  codeSendCount: number
  codeWindowStartedAt: Date | null
}

/** The member's code row, locked — created on first use. */
export async function lockCodeRow(tx: Tx, orgId: string, accountId: string): Promise<CodeRow> {
  // Through the ORM, not raw SQL: these columns are `timestamp`, and a raw Date
  // parameter would be shifted by the session time zone.
  await tx.loyaltyTillCode.createMany({
    data: [{ organizationId: orgId, loyaltyAccountId: accountId }],
    skipDuplicates: true,
  })
  const rows = await tx.$queryRaw<CodeRow[]>`
    SELECT "id", "target", "codeHash", "codeExpiresAt", "codeSentAt", "codeAttempts", "codeSendCount", "codeWindowStartedAt"
    FROM "loyalty_till_codes"
    WHERE "organizationId" = ${orgId} AND "loyaltyAccountId" = ${accountId} FOR UPDATE
  `
  return rows[0]
}
