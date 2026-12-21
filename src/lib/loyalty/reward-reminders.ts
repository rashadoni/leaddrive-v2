/**
 * «Напомнить в WhatsApp» on the loyalty dashboard (owner 2026-12-06, mockup
 * «Панель лояльности» — «Давай»; built 2026-12-07 on «начинай»): the members
 * who have points enough for a reward hear it from the company's number —
 * «your balance is 240, enough for «Pulsuz kofe»; show the code at the till».
 *
 * One press of a person, never a schedule:
 *   - Who: a member whose points reach an active reward that is still in stock;
 *     the message names the dearest such reward.
 *   - Who not, and the panel says how many of each: STOP, the member's own
 *     switch on the card, no phone — the same rule as every loyalty message
 *     (`reachOf`) — and anybody reminded in the last REMINDER_GAP_DAYS.
 *   - Each member is claimed BEFORE the send by moving `rewardReminderAt` with a
 *     compare-and-swap: two presses at once remind a member once.
 *   - At most REMINDERS_PER_PRESS a press; the rest wait for the next press.
 *   - The text is the company's own WhatsApp template (`reward_ready`), submitted
 *     the first time anybody opens the reminder; until Meta approves it nothing goes.
 *
 * Runs in the caller's tenant scope.
 */
import { prisma } from "@/lib/prisma"
import { cardToken } from "./card-link"
import {
  loadSender,
  reachOf,
  sendWithRetry,
  writeMessage,
  type MemberReach,
  type OrgSender,
} from "./whatsapp-notices"
import { ensureLoyaltyTemplates, REWARD_REMINDER_KIND, storedLoyaltyTemplates, type LoyaltyTemplateKind } from "./whatsapp-templates"

/** A member is not reminded again sooner than this. */
export const REMINDER_GAP_DAYS = 14
/** Members reminded by one press. */
export const REMINDERS_PER_PRESS = 100
/** Sends in flight at once. */
const SEND_POOL = 4
const DAY_MS = 86_400_000

type Fetch = typeof fetch

export interface RewardOffer {
  name: string
  cost: number
  /** Claims left, or null for no limit. */
  left: number | null
}

/** The dearest reward the points reach that is still in stock, or null. */
export function affordableReward(points: number, rewards: readonly RewardOffer[]): RewardOffer | null {
  let best: RewardOffer | null = null
  for (const reward of rewards) {
    if (reward.cost > points || (reward.left !== null && reward.left <= 0)) continue
    if (!best || reward.cost > best.cost) best = reward
  }
  return best
}

export type ReminderRefusal = "NOT_ENABLED" | "NO_NUMBER" | "TEMPLATE_PENDING" | "TEMPLATE_REJECTED" | "NO_REWARD"

export interface ReminderPlan {
  /** Why nothing can go now, or null. */
  refusal: ReminderRefusal | null
  /** Meta's word on the reminder text: APPROVED | PENDING | REJECTED | … | MISSING. */
  template: { status: string; category: string | null } | null
  /** Members whose points reach a reward in stock. */
  canClaim: number
  /** Of them, who a press would write to now (at most REMINDERS_PER_PRESS go per press). */
  ready: number
  notReached: { noPhone: number; stopped: number; turnedOff: number; recent: number }
  gapDays: number
  perPress: number
}

/** One member a panel press may write to: who, where, and the template's values. */
export interface PanelTarget {
  id: string
  points: number
  cardLinkVersion: number
  /** The member's own stamp of the last such message (the compare-and-swap reads it back). */
  stampAt: Date | null
  reach: MemberReach
  /** The template's body values. */
  body: string[]
}

interface Candidate extends PanelTarget {
  reward: RewardOffer
}

async function loadRewards(orgId: string): Promise<RewardOffer[]> {
  const rewards: Array<{ id: string; name: string; pointsCost: number; stockLimit: number | null }> = await prisma.loyaltyReward.findMany({
    where: { organizationId: orgId, isActive: true },
    select: { id: true, name: true, pointsCost: true, stockLimit: true },
  })
  const limited = rewards.filter((reward) => reward.stockLimit !== null).map((reward) => reward.id)
  const used: Array<{ loyaltyRewardId: string; _count: { _all: number } }> = limited.length
    ? ((await prisma.loyaltyRedemption.groupBy({
        by: ["loyaltyRewardId"],
        where: { organizationId: orgId, loyaltyRewardId: { in: limited }, status: { not: "cancelled" } },
        _count: { _all: true },
      })) as unknown as Array<{ loyaltyRewardId: string; _count: { _all: number } }>)
    : []
  const usedOf = new Map(used.map((row) => [row.loyaltyRewardId, row._count._all]))
  return rewards.map((reward) => ({
    name: reward.name,
    cost: reward.pointsCost,
    left: reward.stockLimit === null ? null : reward.stockLimit - (usedOf.get(reward.id) ?? 0),
  }))
}

/** Where each member is written to — the rule of every loyalty message (`reachOf`). */
export async function loadReach(
  orgId: string,
  accounts: ReadonlyArray<{ id: string; contactId: string; whatsappNoticesOffAt: Date | null }>,
  timezone: string | null,
): Promise<Map<string, MemberReach>> {
  const contactIds = accounts.map((account) => account.contactId)
  const contacts = new Map<string, { phone: string | null; phones: string[] }>()
  const stopped = new Set<string>()
  for (let index = 0; index < contactIds.length; index += 5_000) {
    const slice = contactIds.slice(index, index + 5_000)
    const [rows, stops]: [Array<{ id: string; phone: string | null; phones: string[] }>, Array<{ contactId: string | null }>] = await Promise.all([
      prisma.contact.findMany({ where: { organizationId: orgId, id: { in: slice } }, select: { id: true, phone: true, phones: true } }),
      prisma.channelPreference.findMany({
        where: { organizationId: orgId, contactId: { in: slice }, channel: "whatsapp", isOptedIn: false },
        select: { contactId: true },
      }),
    ])
    for (const row of rows) contacts.set(row.id, { phone: row.phone, phones: row.phones })
    for (const row of stops) if (row.contactId) stopped.add(row.contactId)
  }
  return new Map(
    accounts.map((account) => [
      account.id,
      reachOf(contacts.get(account.contactId) ?? null, stopped.has(account.contactId), account.whatsappNoticesOffAt, timezone),
    ]),
  )
}

/** Every member whose points reach a reward in stock, with where they are written to. */
async function loadCandidates(orgId: string, sender: OrgSender | null, timezone: string | null): Promise<Candidate[]> {
  const rewards = await loadRewards(orgId)
  const inStock = rewards.filter((reward) => reward.left === null || reward.left > 0)
  if (inStock.length === 0) return []
  const cheapest = Math.min(...inStock.map((reward) => reward.cost))
  const accounts: Array<{ id: string; contactId: string; points: number; cardLinkVersion: number; whatsappNoticesOffAt: Date | null; rewardReminderAt: Date | null }> =
    await prisma.loyaltyAccount.findMany({
      where: { organizationId: orgId, points: { gte: cheapest } },
      select: { id: true, contactId: true, points: true, cardLinkVersion: true, whatsappNoticesOffAt: true, rewardReminderAt: true },
      orderBy: [{ points: "desc" }, { id: "asc" }],
    })
  const reach = await loadReach(orgId, accounts, timezone)
  const candidates: Candidate[] = []
  for (const account of accounts) {
    const reward = affordableReward(account.points, inStock)
    if (!reward) continue
    candidates.push({
      id: account.id,
      points: account.points,
      cardLinkVersion: account.cardLinkVersion,
      stampAt: account.rewardReminderAt,
      reward,
      reach: reach.get(account.id)!,
      body: [sender?.name ?? "", String(account.points), reward.name],
    })
  }
  return candidates
}

/** Who a press would write to now, and why the others not. */
export function sortTargets<T extends PanelTarget>(targets: readonly T[], gapDays: number, now: Date) {
  const notReached = { noPhone: 0, stopped: 0, turnedOff: 0, recent: 0 }
  const ready: T[] = []
  for (const target of targets) {
    if (!target.reach.ok) {
      if (target.reach.reason === "no_phone") notReached.noPhone++
      else if (target.reach.reason === "stopped") notReached.stopped++
      else notReached.turnedOff++
    } else if (target.stampAt && now.getTime() - target.stampAt.getTime() < gapDays * DAY_MS) notReached.recent++
    else ready.push(target)
  }
  return { ready, notReached }
}

export async function orgSender(orgId: string): Promise<OrgSender | null> {
  const organization: { name: string; settings: unknown } | null = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { name: true, settings: true },
  })
  return organization ? loadSender(orgId, organization) : null
}

/**
 * A panel text at Meta: asked once, submitted when Meta has none. A person
 * opened the panel action, so this is not throttled.
 */
export async function panelTemplateState(
  sender: OrgSender,
  kind: LoyaltyTemplateKind,
  deps: { fetch?: Fetch },
): Promise<{ status: string; category: string | null }> {
  if (!sender.config) return { status: "MISSING", category: null }
  if (sender.approved.has(kind)) {
    const [stored] = await storedLoyaltyTemplates(sender.orgId, sender.config.id, sender.locale, [kind])
    return { status: "APPROVED", category: stored?.category ?? null }
  }
  try {
    const [state] = await ensureLoyaltyTemplates(sender.orgId, sender.config, sender.locale, deps, [kind])
    if (state?.status === "APPROVED") sender.approved.add(kind)
    return { status: state?.status ?? "MISSING", category: state?.category ?? null }
  } catch {
    return { status: "MISSING", category: null }
  }
}

/** Why a panel text cannot go now (the sender's switch, the number, Meta's word), or null. */
export function senderBlock(sender: OrgSender | null, template: { status: string } | null): "NOT_ENABLED" | "NO_NUMBER" | "TEMPLATE_PENDING" | "TEMPLATE_REJECTED" | null {
  if (!sender || !sender.setting.enabled) return "NOT_ENABLED"
  if (!sender.config) return "NO_NUMBER"
  if (template?.status === "APPROVED") return null
  if (template && ["REJECTED", "DISABLED", "PAUSED"].includes(template.status)) return "TEMPLATE_REJECTED"
  return "TEMPLATE_PENDING"
}

function refusalOf(sender: OrgSender | null, template: { status: string } | null, canClaim: number): ReminderRefusal | null {
  if (!sender || !sender.setting.enabled) return "NOT_ENABLED"
  if (!sender.config) return "NO_NUMBER"
  if (canClaim === 0) return "NO_REWARD"
  return senderBlock(sender, template)
}

/** What a press would do now. Submits the reminder text to Meta the first time. */
export async function planRewardReminders(orgId: string, now: Date = new Date(), deps: { fetch?: Fetch } = {}): Promise<ReminderPlan> {
  const sender = await orgSender(orgId)
  const candidates = await loadCandidates(orgId, sender, sender?.timezone ?? null)
  const template = sender?.setting.enabled && sender.config ? await panelTemplateState(sender, REWARD_REMINDER_KIND, deps) : null
  const { ready, notReached } = sortTargets(candidates, REMINDER_GAP_DAYS, now)
  return {
    refusal: refusalOf(sender, template, candidates.length),
    template,
    canClaim: candidates.length,
    ready: ready.length,
    notReached,
    gapDays: REMINDER_GAP_DAYS,
    perPress: REMINDERS_PER_PRESS,
  }
}

export type ReminderResult =
  | { ok: false; code: ReminderRefusal }
  | { ok: true; sent: number; failed: number; skipped: number; left: number }

/**
 * The press of a panel action: write to the ready members, at most `perPress`
 * of them. Each member is claimed BEFORE the send by moving its stamp with a
 * compare-and-swap, so two presses at once write to a member once.
 */
export async function pressSend(input: {
  orgId: string
  sender: OrgSender
  kind: LoyaltyTemplateKind
  stamp: "rewardReminderAt" | "walletInviteAt"
  ready: readonly PanelTarget[]
  perPress: number
  now: Date
  deps: { fetch?: Fetch; retryDelayMs?: number }
}): Promise<{ sent: number; failed: number; skipped: number; left: number }> {
  const { orgId, sender, kind, stamp, ready, perPress, now, deps } = input
  const config = sender.config!
  const batch = ready.slice(0, perPress)
  const outcome = { sent: 0, failed: 0, skipped: 0 }

  const write = async (target: PanelTarget) => {
    if (!target.reach.ok) return
    // Once: the member is this press's only if the stamp is still the one read.
    const claim = await prisma.loyaltyAccount.updateMany(
      stamp === "rewardReminderAt"
        ? { where: { id: target.id, organizationId: orgId, rewardReminderAt: target.stampAt }, data: { rewardReminderAt: now } }
        : { where: { id: target.id, organizationId: orgId, walletInviteAt: target.stampAt }, data: { walletInviteAt: now } },
    )
    if (claim.count !== 1) {
      outcome.skipped++
      return
    }
    const base = {
      organizationId: orgId,
      loyaltyAccountId: target.id,
      kind,
      points: 0,
      balance: target.points,
      channelConfigId: config.id,
      now,
    }
    const token = cardToken(target.id, target.cardLinkVersion)
    if (!token) {
      await writeMessage({ ...base, status: "not_sent", reason: "no_secret" })
      outcome.failed++
      return
    }
    const result = await sendWithRetry(config, { to: target.reach.phone, kind, locale: sender.locale, body: target.body, token }, deps)
    if (result.status === "sent") {
      await writeMessage({ ...base, status: "sent", waMessageId: result.messageId })
      outcome.sent++
    } else {
      await writeMessage({ ...base, status: "failed", reason: result.reason })
      outcome.failed++
    }
  }

  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(SEND_POOL, batch.length) }, async () => {
      while (next < batch.length) {
        const target = batch[next++]
        try {
          await write(target)
        } catch (error) {
          // Not retried: it may have gone out.
          console.error(`[loyalty/${kind}] account ${target.id} stopped`, error instanceof Error ? error.name : typeof error)
          outcome.failed++
        }
      }
    }),
  )
  return { ...outcome, left: ready.length - batch.length }
}

/** The press: remind the ready members, at most REMINDERS_PER_PRESS of them. */
export async function sendRewardReminders(
  orgId: string,
  now: Date = new Date(),
  deps: { fetch?: Fetch; retryDelayMs?: number } = {},
): Promise<ReminderResult> {
  const sender = await orgSender(orgId)
  const candidates = await loadCandidates(orgId, sender, sender?.timezone ?? null)
  const template = sender?.setting.enabled && sender.config ? await panelTemplateState(sender, REWARD_REMINDER_KIND, deps) : null
  const refusal = refusalOf(sender, template, candidates.length)
  if (refusal || !sender?.config) return { ok: false, code: refusal ?? "NO_NUMBER" }
  const { ready } = sortTargets(candidates, REMINDER_GAP_DAYS, now)
  const outcome = await pressSend({ orgId, sender, kind: REWARD_REMINDER_KIND, stamp: "rewardReminderAt", ready, perPress: REMINDERS_PER_PRESS, now, deps })
  return { ok: true, ...outcome }
}

export interface AwayMember {
  accountId: string
  name: string
  tier: string | null
  points: number
  lastVisitAt: string
}

/**
 * «Показать список» — the members not seen at the till for AWAY_AFTER_DAYS,
 * the ones who stopped coming most recently first (they are the easiest to win
 * back). A visit is what the panel calls a visit: a staff credit at the till.
 */
export async function loadAwayMembers(
  orgId: string,
  awayAfterDays: number,
  limit: number,
  now: Date = new Date(),
): Promise<{ total: number; members: AwayMember[] }> {
  const before = new Date(now.getTime() - awayAfterDays * DAY_MS)
  type AwayRow = { id: string; contactId: string; tier: string | null; points: number; lastVisitAt: Date; total: bigint }
  const rows: AwayRow[] = await prisma.$queryRaw<AwayRow[]>`
    SELECT a."id", a."contactId", a."tier", a."points", v."lastVisitAt", COUNT(*) OVER () AS "total"
    FROM "loyalty_accounts" a
    JOIN (
      SELECT t."loyaltyAccountId", MAX(t."createdAt") AS "lastVisitAt"
      FROM "loyalty_transactions" t
      WHERE t."organizationId" = ${orgId}
        AND t."type" = 'earn' AND t."referenceId" IS NULL AND t."createdBy" IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM "loyalty_till_purchases" p
          WHERE p."earnTransactionId" = t."id" AND p."cancelledAt" IS NOT NULL
        )
      GROUP BY t."loyaltyAccountId"
    ) v ON v."loyaltyAccountId" = a."id"
    WHERE a."organizationId" = ${orgId} AND v."lastVisitAt" < ${before}
    ORDER BY v."lastVisitAt" DESC, a."id" ASC
    LIMIT ${limit}`
  const contactIds = rows.map((row) => row.contactId)
  const contacts: Array<{ id: string; fullName: string | null; email: string | null }> = contactIds.length
    ? await prisma.contact.findMany({ where: { organizationId: orgId, id: { in: contactIds } }, select: { id: true, fullName: true, email: true } })
    : []
  const names = new Map(contacts.map((row) => [row.id, row.fullName?.trim() || row.email || "—"]))
  return {
    total: rows.length > 0 ? Number(rows[0].total) : 0,
    members: rows.map((row) => ({
      accountId: row.id,
      name: names.get(row.contactId) ?? "—",
      tier: row.tier,
      points: row.points,
      lastVisitAt: row.lastVisitAt.toISOString(),
    })),
  }
}
