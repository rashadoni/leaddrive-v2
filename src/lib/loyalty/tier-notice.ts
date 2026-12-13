import { shownTier, type StoredTier } from "@/lib/loyalty/seed-texts"
import { loyaltyTierNotice } from "@/lib/notifications/crm-notice-text"
import { notifyInLanguage } from "@/lib/notifications/notify-in-language"
import { prisma } from "@/lib/prisma"

/**
 * Tells the team a member reached another tier — by the tier's name, not its code («gold»): a default name in the
 * reader's language, a name the company gave exactly as written. Never throws: the points are already on the card.
 */
export async function notifyTierChanged(input: { organizationId: string; tier: string | null; entityId: string }): Promise<void> {
  const { organizationId, tier: code, entityId } = input
  try {
    const tier: StoredTier | null = code
      ? await prisma.loyaltyTier.findFirst({ where: { organizationId, code }, select: { code: true, name: true, description: true, minLifetimePoints: true } })
      : null
    await notifyInLanguage({
      organizationId,
      type: "success",
      text: (locale) => loyaltyTierNotice({ tier: tier ? shownTier(tier, locale).name : code })(locale),
      entityType: "loyalty",
      entityId,
      kind: "loyalty.tier_changed",
    })
  } catch (error) {
    console.error("[loyalty] tier notice failed:", error instanceof Error ? error.message : error)
  }
}
