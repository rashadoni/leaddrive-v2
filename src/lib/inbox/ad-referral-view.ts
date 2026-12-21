/**
 * The ad a message came from, as the inbox draws it — read back from the message's (or the
 * conversation's) `metadata.adReferral`. Pure: the inbox page imports it.
 *
 * Everything here arrived from outside. The picture is shown only when it is a file the CRM itself
 * kept for this purpose (`/uploads/inbox/<org>/<name>`), never a link to somewhere else.
 */

export type MessageAdReferral = {
  adId: string | null
  headline: string | null
  imageUrl: string | null
}

const KEPT_FILE = /^\/uploads\/inbox\/[A-Za-z0-9_-]+\/[a-f0-9]+\.(?:jpe?g|png|webp|gif)$/

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  const clean = value.trim().slice(0, max)
  return clean || null
}

/** A kept picture of ours, or null. */
export function keptAdImage(value: unknown): string | null {
  return typeof value === "string" && KEPT_FILE.test(value) ? value : null
}

export function storedMessageAdReferral(metadata: unknown): MessageAdReferral | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null
  const raw = (metadata as { adReferral?: unknown }).adReferral
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const row = raw as Record<string, unknown>
  const adId = text(row.adId ?? row.sourceId, 64)
  const headline = text(row.headline, 200)
  const imageUrl = keptAdImage(row.imageUrl)
  if (!adId && !headline && !imageUrl) return null
  return { adId, headline, imageUrl }
}
