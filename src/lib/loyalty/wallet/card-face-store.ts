/**
 * Reads a member's card face for the wallets (card-face.ts) — the same facts the
 * card at its link reads (src/lib/loyalty/member-card.ts).
 */
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { cardToken, cardUrl, maskedMemberNumber } from "../card-link"
import { tierProgressIn } from "../member-card"
import { seedLanguage, type StoredTier } from "../seed-texts"
import type { CardLocale } from "../member-card-types"
import { walletColor, type WalletCardFace } from "./card-face"

export interface WalletAccountRow {
  id: string
  organizationId: string
  contactId: string
  points: number
  lifetimePoints: number
  cardLinkVersion: number
  updatedAt: Date
  walletGoogleAt: Date | null
  walletAppleAt: Date | null
  walletFingerprint: string | null
  walletSyncedAt: Date | null
  walletChangedAt: Date | null
}

export const WALLET_ACCOUNT_SELECT = {
  id: true, organizationId: true, contactId: true, points: true, lifetimePoints: true, cardLinkVersion: true,
  updatedAt: true, walletGoogleAt: true, walletAppleAt: true, walletFingerprint: true, walletSyncedAt: true,
  walletChangedAt: true,
} as const

/** The account by its id, whatever organization it is in — for Apple's device calls, which name only the card. */
export async function walletAccount(accountId: string): Promise<WalletAccountRow | null> {
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(accountId)) return null
  return runWithRlsBypass(() => prisma.loyaltyAccount.findUnique({ where: { id: accountId }, select: WALLET_ACCOUNT_SELECT }))
}

const asCardLocale = (value: string): CardLocale => (value === "ru" || value === "en" ? value : "az")

/** The face of the card as it is now; null when the server cannot sign a card link. */
export async function loadWalletFace(account: WalletAccountRow): Promise<WalletCardFace | null> {
  const token = cardToken(account.id, account.cardLinkVersion)
  if (!token) return null
  const orgId = account.organizationId
  return runWithTenant(orgId, async () => {
    const [organization, contact, tiers, reward]: [
      { name: string; settings: unknown; branding: unknown } | null,
      { fullName: string | null } | null,
      StoredTier[],
      { name: string; pointsCost: number } | null,
    ] = await Promise.all([
      prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true, branding: true } }),
      prisma.contact.findFirst({ where: { id: account.contactId, organizationId: orgId }, select: { fullName: true } }),
      prisma.loyaltyTier.findMany({ where: { organizationId: orgId, isActive: true }, select: { code: true, name: true, description: true, minLifetimePoints: true } }),
      prisma.loyaltyReward.findFirst({
        where: { organizationId: orgId, isActive: true },
        orderBy: [{ pointsCost: "asc" }, { createdAt: "asc" }],
        select: { name: true, pointsCost: true },
      }),
    ])
    if (!organization) return null
    const progress = tierProgressIn(tiers, account.lifetimePoints, seedLanguage(organizationLocale(organization.settings)))
    return {
      accountId: account.id,
      organizationId: orgId,
      company: organization.name,
      locale: asCardLocale(organizationLocale(organization.settings)),
      memberName: contact?.fullName?.trim() || null,
      number: maskedMemberNumber(account.contactId),
      points: account.points,
      tier: progress.tier,
      next: progress.next ? { name: progress.next.name, pointsToGo: progress.next.pointsToGo } : null,
      reward: reward ? { name: reward.name, cost: reward.pointsCost } : null,
      token,
      cardUrl: cardUrl(token),
      color: walletColor(organization.branding),
    }
  })
}

/** The company's name and colour, for its mark. */
export async function walletCompany(organizationId: string): Promise<{ company: string; color: string } | null> {
  const organization: { name: string; branding: unknown } | null = await runWithRlsBypass(() =>
    prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true, branding: true } }),
  )
  return organization ? { company: organization.name, color: walletColor(organization.branding) } : null
}
