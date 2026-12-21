/**
 * The ad a Messenger / Instagram Direct message came from, made ready to keep (lib/inbox/ad-referral
 * says why). Shared by both webhooks.
 *
 * The ad's picture is downloaded now, through the same Meta-hosts-only transport as a customer's
 * photo, and stored encrypted like one: Meta's link expires within days, and the picture is the whole
 * point — it is the product the customer asks the price of. Not an image (a video ad Meta gave no
 * still for), or the download failed: the message keeps the ad's title without a picture.
 */
import { readMetaDmAdReferral, type AdReferral } from "@/lib/inbox/ad-referral"
import { fetchAndStoreMetaMedia } from "@/lib/inbox/meta-media"
import type { MessageAdReferral } from "@/lib/inbox/ad-referral-view"

export type KeptMetaDmAdReferral = {
  /** For the conversation: first touch (`recordAdReferral`). */
  referral: AdReferral
  /** For the message row's `metadata.adReferral`. */
  message: MessageAdReferral
}

export async function keepMetaDmAdReferral(
  event: unknown,
  organizationId: string,
  store: typeof fetchAndStoreMetaMedia = fetchAndStoreMetaMedia,
): Promise<KeptMetaDmAdReferral | null> {
  const read = readMetaDmAdReferral(event)
  if (!read) return null
  let imageUrl: string | null = null
  if (read.imageUrl) {
    try {
      const kept = await store(read.imageUrl, organizationId)
      if (kept?.kind === "image") imageUrl = kept.url
    } catch {
      imageUrl = null
    }
  }
  const referral: AdReferral = { ...read, imageUrl }
  return { referral, message: { adId: referral.sourceId, headline: referral.headline, imageUrl } }
}

/** After the message row exists: the conversation remembers its first ad. Never throws. */
export async function rememberConversationAd(input: {
  organizationId: string
  conversationId: string
  kept: KeptMetaDmAdReferral | null
  log: string
}): Promise<void> {
  if (!input.kept) return
  try {
    const { recordAdReferral } = await import("@/lib/inbox/ad-referral")
    await recordAdReferral({ orgId: input.organizationId, conversationId: input.conversationId, referral: input.kept.referral })
  } catch (e) {
    console.error(`${input.log} ad referral not recorded:`, e)
  }
}
