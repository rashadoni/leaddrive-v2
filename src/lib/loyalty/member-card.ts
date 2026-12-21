/**
 * What the member's card link shows (`/k/<token>`, owner 2026-12-04): one
 * place that decides what a person with no login is told, so the page cannot
 * say more than this answer does.
 *
 * Only display fields: the company's name, the member's name, the last four of
 * the card number, the QR the till scans (the link's own token, never the
 * permanent number), balance, tier and the way to the next one,
 * the active rewards, recent movements in plain words. Never the reason text a
 * staff member typed, who did it, an invoice or another member.
 */
import QRCode from "qrcode"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { maskedMemberNumber, readCardToken } from "./card-link"
import { readLoyaltyWhatsAppSetting } from "./whatsapp-notices"
import { seedLanguage, shownTier, type SeedLanguage, type StoredTier } from "./seed-texts"
import { walletsAvailable } from "./wallet/config"
import type { CardHistoryKind, MemberCardView } from "./member-card-types"

export type { CardHistoryKind, MemberCardView } from "./member-card-types"

export type MemberCardAnswer = MemberCardView | { state: "invalid" }

const HISTORY = 10
/** The card's «last opened» is written at most this often. */
const OPENED_EVERY_MS = 60_000

const KIND: Record<string, CardHistoryKind> = {
  earn: "earn",
  redeem: "redeem",
  expire: "expire",
  adjustment_credit: "credit",
  adjustment_debit: "debit",
}

type TierRow = { name: string; minLifetimePoints: number }

/** The member's tier and the way to the next one, by lifetime points. */
export function tierProgress(tiers: readonly TierRow[], lifetimePoints: number) {
  const ordered = [...tiers].sort((a, b) => a.minLifetimePoints - b.minLifetimePoints)
  const current = [...ordered].reverse().find((tier) => tier.minLifetimePoints <= lifetimePoints) ?? null
  const next = ordered.find((tier) => tier.minLifetimePoints > lifetimePoints) ?? null
  if (!next) return { tier: current?.name ?? null, next: null }
  const from = current?.minLifetimePoints ?? 0
  const span = next.minLifetimePoints - from
  const progressPct = span > 0 ? Math.min(99, Math.max(0, Math.floor(((lifetimePoints - from) / span) * 100))) : 0
  return { tier: current?.name ?? null, next: { name: next.name, pointsToGo: next.minLifetimePoints - lifetimePoints, progressPct } }
}

/** The same progress with the default tiers named in `language`. */
export function tierProgressIn(tiers: readonly StoredTier[], lifetimePoints: number, language: SeedLanguage) {
  return tierProgress(
    tiers.map((tier) => ({ name: shownTier(tier, language).name, minLifetimePoints: tier.minLifetimePoints })),
    lifetimePoints,
  )
}

function tierInEachLanguage(tiers: readonly StoredTier[], lifetimePoints: number): NonNullable<MemberCardView["tierIn"]> {
  const said = (language: SeedLanguage) => {
    const progress = tierProgressIn(tiers, lifetimePoints, language)
    return { tier: progress.tier, next: progress.next?.name ?? null }
  }
  return { az: said("az"), ru: said("ru"), en: said("en") }
}

async function qrOf(value: string): Promise<string | null> {
  try {
    return await QRCode.toDataURL(value, { margin: 1, width: 320 })
  } catch {
    return null
  }
}

async function organizationCard(orgId: string) {
  const organization: { name: string; settings: unknown } | null = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { name: true, settings: true },
  })
  if (!organization) return null
  const [tiers, rewards]: [StoredTier[], Array<{ name: string; pointsCost: number }>] = await Promise.all([
    prisma.loyaltyTier.findMany({ where: { organizationId: orgId, isActive: true }, select: { code: true, name: true, description: true, minLifetimePoints: true } }),
    prisma.loyaltyReward.findMany({
      where: { organizationId: orgId, isActive: true },
      orderBy: [{ pointsCost: "asc" }, { createdAt: "asc" }],
      take: 12,
      select: { name: true, pointsCost: true },
    }),
  ])
  return {
    company: organization.name,
    locale: organizationLocale(organization.settings),
    messagesOn: readLoyaltyWhatsAppSetting(organization.settings).enabled,
    tiers,
    rewards: rewards.map((reward) => ({ name: reward.name, cost: reward.pointsCost })),
  }
}

/** A card with made-up numbers in the organization's name — the sample link of the test message. */
async function sampleCard(orgId: string): Promise<MemberCardAnswer> {
  return runWithTenant(orgId, async () => {
    const organization = await organizationCard(orgId)
    if (!organization) return { state: "invalid" as const }
    const lifetimePoints = 640
    const progress = tierProgressIn(organization.tiers, lifetimePoints, seedLanguage(organization.locale))
    const day = 86_400_000
    const now = Date.now()
    return {
      state: "ok" as const,
      sample: true,
      company: organization.company,
      locale: organization.locale,
      member: { name: null, number: "•••• 0000" },
      points: 170,
      tier: progress.tier,
      next: progress.next,
      tierIn: tierInEachLanguage(organization.tiers, lifetimePoints),
      rewards: organization.rewards,
      history: [
        { kind: "redeem" as const, delta: -150, at: new Date(now - 3_600_000).toISOString(), reward: organization.rewards[0]?.name ?? null },
        { kind: "earn" as const, delta: 12, at: new Date(now - 2 * day).toISOString(), reward: null },
        { kind: "earn" as const, delta: 23, at: new Date(now - 9 * day).toISOString(), reward: null },
      ],
      qr: await qrOf("sample"),
      notices: organization.messagesOn ? ("on" as const) : ("none" as const),
      // A made-up card has no account a wallet could keep.
      wallets: { apple: false, google: false },
    }
  })
}

type AccountRow = {
  id: string
  organizationId: string
  contactId: string
  points: number
  lifetimePoints: number
  cardLinkVersion: number
  cardOpenedAt: Date | null
  whatsappNoticesOffAt: Date | null
}

/** The account a member token names, if the token is still its current one. */
export async function accountForCardToken(token: unknown): Promise<AccountRow | null> {
  const claim = readCardToken(token)
  if (!claim || claim.kind !== "member") return null
  const account: AccountRow | null = await runWithRlsBypass(() =>
    prisma.loyaltyAccount.findUnique({
      where: { id: claim.accountId },
      select: {
        id: true, organizationId: true, contactId: true, points: true, lifetimePoints: true,
        cardLinkVersion: true, cardOpenedAt: true, whatsappNoticesOffAt: true,
      },
    }),
  )
  return account && account.cardLinkVersion === claim.version ? account : null
}

/**
 * The card a token opens. `stampOpened: false` when the person opening it is
 * signed in to the CRM — a member of staff checking the link is not the member
 * opening their card, and the member page says «клиент открывал».
 */
export async function loadMemberCard(
  token: unknown,
  now: Date = new Date(),
  opts: { stampOpened?: boolean } = {},
): Promise<MemberCardAnswer> {
  const claim = readCardToken(token)
  if (!claim) return { state: "invalid" }
  if (claim.kind === "sample") return sampleCard(claim.organizationId)
  const account = await accountForCardToken(token)
  if (!account) return { state: "invalid" }
  const orgId = account.organizationId

  return runWithTenant(orgId, async () => {
    const organization = await organizationCard(orgId)
    if (!organization) return { state: "invalid" as const }
    const [contact, stop, movements]: [
      { fullName: string | null } | null,
      { id: string } | null,
      Array<{ id: string; type: string; delta: number; createdAt: Date }>,
    ] = await Promise.all([
      prisma.contact.findFirst({ where: { id: account.contactId, organizationId: orgId }, select: { fullName: true } }),
      prisma.channelPreference.findFirst({
        where: { organizationId: orgId, contactId: account.contactId, channel: "whatsapp", isOptedIn: false },
        select: { id: true },
      }),
      prisma.loyaltyTransaction.findMany({
        where: { organizationId: orgId, loyaltyAccountId: account.id },
        orderBy: { createdAt: "desc" },
        take: HISTORY,
        select: { id: true, type: true, delta: true, createdAt: true },
      }),
    ])
    const redemptions: Array<{ transactionId: string | null; reward: { name: string } }> = movements.length
      ? await prisma.loyaltyRedemption.findMany({
          where: { organizationId: orgId, transactionId: { in: movements.map((movement) => movement.id) } },
          select: { transactionId: true, reward: { select: { name: true } } },
        })
      : []
    const rewardOf = new Map(redemptions.map((row) => [row.transactionId, row.reward.name]))

    const stamp = opts.stampOpened !== false
    if (stamp && (!account.cardOpenedAt || now.getTime() - account.cardOpenedAt.getTime() >= OPENED_EVERY_MS)) {
      await prisma.loyaltyAccount
        .updateMany({ where: { id: account.id, organizationId: orgId }, data: { cardOpenedAt: now } })
        .catch(() => {})
    }

    const progress = tierProgressIn(organization.tiers, account.lifetimePoints, seedLanguage(organization.locale))
    const notices: MemberCardView["notices"] = !organization.messagesOn
      ? "none"
      : stop
        ? "stopped"
        : account.whatsappNoticesOffAt
          ? "off"
          : "on"
    return {
      state: "ok" as const,
      sample: false,
      company: organization.company,
      locale: organization.locale,
      member: { name: contact?.fullName ?? null, number: maskedMemberNumber(account.contactId) },
      points: account.points,
      tier: progress.tier,
      next: progress.next,
      tierIn: tierInEachLanguage(organization.tiers, account.lifetimePoints),
      rewards: organization.rewards,
      history: movements.map((movement) => ({
        kind: KIND[movement.type] ?? "credit",
        delta: movement.delta,
        at: movement.createdAt.toISOString(),
        reward: rewardOf.get(movement.id) ?? null,
      })),
      // The link's own token: the till takes it only while it is current
      // (src/app/api/v1/loyalty-accounts/resolve), so «Новая ссылка» retires it.
      qr: await qrOf(String(token)),
      notices,
      wallets: walletsAvailable(),
    }
  })
}

export type NoticeSwitchResult = { ok: true; notices: "on" | "off" } | { ok: false; code: "INVALID" | "STOPPED" }

/** The member's own switch at the bottom of the card. STOP is lifted only by START in WhatsApp. */
export async function switchMemberNotices(token: unknown, on: boolean, now: Date = new Date()): Promise<NoticeSwitchResult> {
  const account = await accountForCardToken(token)
  if (!account) return { ok: false, code: "INVALID" }
  return runWithTenant(account.organizationId, async () => {
    if (on) {
      const stop: { id: string } | null = await prisma.channelPreference.findFirst({
        where: { organizationId: account.organizationId, contactId: account.contactId, channel: "whatsapp", isOptedIn: false },
        select: { id: true },
      })
      if (stop) return { ok: false as const, code: "STOPPED" as const }
    }
    await prisma.loyaltyAccount.updateMany({
      where: { id: account.id, organizationId: account.organizationId, cardLinkVersion: account.cardLinkVersion },
      data: { whatsappNoticesOffAt: on ? null : now },
    })
    return { ok: true as const, notices: on ? ("on" as const) : ("off" as const) }
  })
}
