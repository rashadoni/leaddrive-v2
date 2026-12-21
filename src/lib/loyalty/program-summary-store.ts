/**
 * Loads what «Как идёт программа» counts (program-summary.ts) and the last
 * events in words. Runs in the caller's tenant scope (withRlsAuth).
 */
import { TILL_CANCEL_BACK_REASON, TILL_CANCEL_REASON, TILL_POINTS_REASON } from "@/lib/loyalty/display-text"
import { prisma } from "@/lib/prisma"
import { walletOffered } from "./wallet-invites"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import {
  buildProgramSummary,
  type AccountSummaryRow,
  type ProgramSummary,
  type RewardGivenRow,
  type SummaryPeriod,
  type VisitRow,
} from "./program-summary"
import { NOT_A_CANCELLED_PURCHASE } from "./till-purchase-store"

const DAY_MS = 86_400_000
/** A café with a busy till still fits; past this the oldest days of the previous period are what goes. */
const VISIT_ROWS_CAP = 60_000
const EVENTS = 15

/**
 * A till credit: the staff, not an invoice or a deal — and not a till purchase
 * that was cancelled (2026-12-07): it was neither a visit nor a sale.
 */
const STAFF_EARN = { type: "earn", referenceId: null, createdBy: { not: null }, ...NOT_A_CANCELLED_PURCHASE } as const

export async function loadProgramSummary(orgId: string, days: SummaryPeriod, now: Date = new Date()): Promise<ProgramSummary> {
  const since = new Date(now.getTime() - 2 * days * DAY_MS)
  const [organization, currency, accountRows, visitRows, firstLast, rewardRows, cheapest, waiting]: [
    { settings: unknown } | null,
    string,
    Array<{ id: string; contactId: string; tier: string | null; points: number; createdAt: Date; selfJoinedAt: Date | null; walletGoogleAt: Date | null; walletAppleAt: Date | null }>,
    Array<{ loyaltyAccountId: string; createdAt: Date; purchaseAmount: unknown; purchaseCurrency: string | null; createdBy: string | null }>,
    Array<{ loyaltyAccountId: string; _min: { createdAt: Date | null }; _max: { createdAt: Date | null } }>,
    Array<{ issuedAt: Date | null; createdAt: Date; pointsSpent: number; confirmation: string | null }>,
    { name: string; pointsCost: number } | null,
    number,
  ] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    resolveOrgDefaultCurrency(orgId),
    prisma.loyaltyAccount.findMany({
      where: { organizationId: orgId },
      select: { id: true, contactId: true, tier: true, points: true, createdAt: true, selfJoinedAt: true, walletGoogleAt: true, walletAppleAt: true },
    }),
    prisma.loyaltyTransaction.findMany({
      where: { organizationId: orgId, ...STAFF_EARN, createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      take: VISIT_ROWS_CAP,
      select: { loyaltyAccountId: true, createdAt: true, purchaseAmount: true, purchaseCurrency: true, createdBy: true },
    }),
    prisma.loyaltyTransaction.groupBy({
      by: ["loyaltyAccountId"],
      where: { organizationId: orgId, ...STAFF_EARN },
      _min: { createdAt: true },
      _max: { createdAt: true },
    }) as unknown as Promise<Array<{ loyaltyAccountId: string; _min: { createdAt: Date | null }; _max: { createdAt: Date | null } }>>,
    prisma.loyaltyRedemption.findMany({
      where: {
        organizationId: orgId,
        status: "fulfilled",
        OR: [{ issuedAt: { gte: since } }, { issuedAt: null, createdAt: { gte: since } }],
      },
      select: { issuedAt: true, createdAt: true, pointsSpent: true, confirmation: true },
    }),
    prisma.loyaltyReward.findFirst({
      where: { organizationId: orgId, isActive: true },
      orderBy: [{ pointsCost: "asc" }, { createdAt: "asc" }],
      select: { name: true, pointsCost: true },
    }),
    prisma.loyaltyRedemption.count({ where: { organizationId: orgId, status: "pending" } }),
  ])

  const names = await memberNames(orgId, accountRows.map((row) => row.contactId))
  const visitsOf = new Map(firstLast.map((row) => [row.loyaltyAccountId, row]))
  const accounts: AccountSummaryRow[] = accountRows.map((row) => ({
    id: row.id,
    contactId: row.contactId,
    name: names.get(row.contactId) ?? "—",
    tier: row.tier,
    points: row.points,
    createdAt: row.createdAt,
    selfJoinedAt: row.selfJoinedAt,
    firstVisitAt: visitsOf.get(row.id)?._min.createdAt ?? null,
    lastVisitAt: visitsOf.get(row.id)?._max.createdAt ?? null,
    inWallet: !!row.walletGoogleAt || !!row.walletAppleAt,
  }))
  const visits: VisitRow[] = visitRows.map((row) => ({
    accountId: row.loyaltyAccountId,
    at: row.createdAt,
    amount: row.purchaseAmount === null || row.purchaseAmount === undefined ? null : Number(row.purchaseAmount),
    currency: row.purchaseCurrency,
    createdBy: row.createdBy,
  }))
  const rewardsGiven: RewardGivenRow[] = rewardRows.map((row) => ({
    at: row.issuedAt ?? row.createdAt,
    pointsSpent: row.pointsSpent,
    confirmation: row.confirmation,
  }))

  const summary = buildProgramSummary({
    now,
    days,
    timeZone: organizationTimezone(organization?.settings) || "Asia/Baku",
    primaryCurrency: currency,
    accounts,
    visits,
    rewardsGiven,
    cheapestReward: cheapest ? { name: cheapest.name, cost: cheapest.pointsCost } : null,
    walletOffered: walletOffered(),
    waitingClaims: waiting,
  })
  // Who credited a busy card, by name.
  const staffIds = [...new Set(summary.busyCards.flatMap((card) => card.by))]
  if (staffIds.length > 0) {
    const staff = await staffNames(orgId, staffIds)
    for (const card of summary.busyCards) card.by = card.by.map((id) => staff.get(id) ?? "—")
  }
  return summary
}

async function memberNames(orgId: string, contactIds: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  for (let index = 0; index < contactIds.length; index += 5_000) {
    const rows: Array<{ id: string; fullName: string | null; email: string | null }> = await prisma.contact.findMany({
      where: { organizationId: orgId, id: { in: contactIds.slice(index, index + 5_000) } },
      select: { id: true, fullName: true, email: true },
    })
    for (const row of rows) names.set(row.id, row.fullName?.trim() || row.email || "—")
  }
  return names
}

async function staffNames(orgId: string, ids: string[]): Promise<Map<string, string>> {
  const rows: Array<{ id: string; name: string | null; email: string }> = await prisma.user.findMany({
    where: { organizationId: orgId, id: { in: ids } },
    select: { id: true, name: true, email: true },
  })
  return new Map(rows.map((row) => [row.id, row.name?.trim() || row.email]))
}

export type ProgramEventKind =
  | "purchase"
  | "credit_by_hand"
  | "auto_earn"
  | "reward"
  | "debit_by_hand"
  | "expire"
  | "refund"
  | "joined"
  /** The points a customer paid part of a purchase with, at the till. */
  | "till_points"
  /** A till purchase cancelled: the points paid back (+) or the points it earned taken off (−). */
  | "till_cancel"

export interface ProgramEvent {
  at: string
  kind: ProgramEventKind
  member: { contactId: string; accountId: string; name: string }
  points: number
  amount: { value: number; currency: string } | null
  /** The reward's name for `reward`. */
  reward: string | null
  /** How a reward was handed over: `code` / `admin` / `off`, or `portal` while it waits. */
  confirmation: string | null
  /** What the staff wrote for a change by hand. */
  reason: string | null
  /** Who did it: a staff member's name, or null — the customer themselves / the system. */
  by: string | null
}

/** The last movements of the program, in the shape the dashboard words them. */
export async function loadProgramEvents(orgId: string): Promise<ProgramEvent[]> {
  const [movements, joins]: [
    Array<{ id: string; loyaltyAccountId: string; type: string; delta: number; reason: string | null; referenceId: string | null; createdBy: string | null; createdAt: Date; purchaseAmount: unknown; purchaseCurrency: string | null }>,
    Array<{ id: string; contactId: string; selfJoinedAt: Date | null }>,
  ] = await Promise.all([
    prisma.loyaltyTransaction.findMany({
      where: { organizationId: orgId },
      orderBy: { createdAt: "desc" },
      take: EVENTS,
      select: { id: true, loyaltyAccountId: true, type: true, delta: true, reason: true, referenceId: true, createdBy: true, createdAt: true, purchaseAmount: true, purchaseCurrency: true },
    }),
    prisma.loyaltyAccount.findMany({
      where: { organizationId: orgId, selfJoinedAt: { not: null } },
      orderBy: { selfJoinedAt: "desc" },
      take: EVENTS,
      select: { id: true, contactId: true, selfJoinedAt: true },
    }),
  ])
  const accountIds = [...new Set([...movements.map((row) => row.loyaltyAccountId), ...joins.map((row) => row.id)])]
  const accounts: Array<{ id: string; contactId: string }> = await prisma.loyaltyAccount.findMany({
    where: { organizationId: orgId, id: { in: accountIds } },
    select: { id: true, contactId: true },
  })
  const contactOf = new Map(accounts.map((row) => [row.id, row.contactId]))
  const [names, staff, redemptions]: [Map<string, string>, Map<string, string>, Array<{ transactionId: string | null; confirmation: string | null; status: string; reward: { name: string } | null }>] = await Promise.all([
    memberNames(orgId, [...new Set(accounts.map((row) => row.contactId))]),
    staffNames(orgId, [...new Set(movements.map((row) => row.createdBy).filter((id): id is string => !!id))]),
    prisma.loyaltyRedemption.findMany({
      where: { organizationId: orgId, transactionId: { in: movements.map((row) => row.id) } },
      select: { transactionId: true, confirmation: true, status: true, reward: { select: { name: true } } },
    }),
  ])
  const redemptionOf = new Map(redemptions.map((row) => [row.transactionId, row]))
  const member = (accountId: string) => {
    const contactId = contactOf.get(accountId) ?? ""
    return { contactId, accountId, name: names.get(contactId) ?? "—" }
  }

  const events: ProgramEvent[] = movements.map((row) => {
    const redemption = redemptionOf.get(row.id)
    const amount = row.purchaseAmount === null || row.purchaseAmount === undefined || !row.purchaseCurrency
      ? null
      : { value: Number(row.purchaseAmount), currency: row.purchaseCurrency }
    let kind: ProgramEventKind
    if (redemption) kind = "reward"
    else if (row.type === "earn") kind = row.referenceId || !row.createdBy ? "auto_earn" : amount ? "purchase" : "credit_by_hand"
    else if (row.type === "expire") kind = "expire"
    else if (row.reason === TILL_POINTS_REASON) kind = "till_points"
    else if (row.reason === TILL_CANCEL_BACK_REASON || row.reason === TILL_CANCEL_REASON) kind = "till_cancel"
    else if (row.type === "adjustment_credit") kind = row.reason?.startsWith("Reward cancelled") ? "refund" : "credit_by_hand"
    else kind = "debit_by_hand"
    const byHand = kind === "credit_by_hand" || kind === "debit_by_hand"
    return {
      at: row.createdAt.toISOString(),
      kind,
      member: member(row.loyaltyAccountId),
      points: row.delta,
      amount,
      reward: redemption?.reward?.name ?? null,
      confirmation: redemption ? (redemption.status === "pending" ? "portal" : redemption.confirmation) : null,
      reason: byHand ? row.reason : null,
      by: row.createdBy ? staff.get(row.createdBy) ?? "—" : null,
    }
  })
  for (const join of joins) {
    events.push({
      at: join.selfJoinedAt!.toISOString(),
      kind: "joined",
      member: { contactId: join.contactId, accountId: join.id, name: names.get(join.contactId) ?? "—" },
      points: 0,
      amount: null,
      reward: null,
      confirmation: null,
      reason: null,
      by: null,
    })
  }
  return events.sort((a, b) => b.at.localeCompare(a.at)).slice(0, EVENTS)
}
