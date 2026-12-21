import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { buildContactWhere } from "@/lib/segment-conditions"
import { phoneKey } from "@/lib/inbox/contact-link"

/**
 * Who a campaign goes to — the part every channel shares.
 *
 * Until 2026-12-04 each channel read a segment its own way: the sender knew
 * company, source, position, name, creation dates and «has e-mail / phone»
 * (SMS, WhatsApp and Telegram not even company and position), while the
 * segment page counted with `buildContactWhere`, which also knows tags, brand,
 * category, engagement, activity and events. A segment «tag VIP — 40 people»
 * sent the letter to every contact with an e-mail. A deleted segment, or the
 * segment mode with no segment chosen, sent it to the whole base as well.
 *
 * Now a segment is read by `buildContactWhere` and nothing else: the people
 * the segment page counts are the people the campaign can reach. A campaign
 * whose segment or source is missing is refused before anything goes out.
 */

export type AudienceRefusal = {
  code: "SEGMENT_MISSING" | "SOURCE_MISSING"
  error: string
}

export const SEGMENT_MISSING: AudienceRefusal = {
  code: "SEGMENT_MISSING",
  error: "The campaign's segment is not chosen or no longer exists. Choose a segment; nothing was sent.",
}

export const SOURCE_MISSING: AudienceRefusal = {
  code: "SOURCE_MISSING",
  error: "The campaign's recipient source is not chosen. Choose a source; nothing was sent.",
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

/**
 * The contacts of a segment, exactly as the segment page counts them — or
 * null when the segment is missing. A segment without conditions is the whole
 * base, as its page shows it.
 */
export async function segmentContactWhere(orgId: string, segmentId: string | null | undefined): Promise<Prisma.ContactWhereInput | null> {
  if (!segmentId) return null
  const segment = await prisma.contactSegment.findFirst({
    where: { id: segmentId, organizationId: orgId },
    select: { conditions: true },
  })
  if (!segment) return null
  return buildContactWhere(orgId, isObjectRecord(segment.conditions) ? segment.conditions : {}) as Prisma.ContactWhereInput
}

/** A campaign's mode names a segment or a source it does not have. */
export function missingAudience(campaign: { recipientMode: string | null; segmentId: string | null; recipientSource: string | null }): AudienceRefusal | null {
  const mode = campaign.recipientMode || "all"
  if (mode === "segment" && !campaign.segmentId) return SEGMENT_MISSING
  if (mode === "source" && !campaign.recipientSource) return SOURCE_MISSING
  return null
}

/** Contacts that turned this channel off on their card. */
export function channelNotRefused(orgId: string, channel: "email" | "sms" | "whatsapp" | "telegram"): Prisma.ContactWhereInput {
  return { channelPreferences: { none: { organizationId: orgId, channel, isOptedIn: false } } }
}

/** One message per address: the first recipient with it wins (contacts come before leads). */
export function oncePerAddress<T>(recipients: readonly T[], address: (recipient: T) => string | null): T[] {
  const seen = new Set<string>()
  const kept: T[] = []
  for (const recipient of recipients) {
    const key = address(recipient)
    if (!key || seen.has(key)) continue
    seen.add(key)
    kept.push(recipient)
  }
  return kept
}

export function emailKey(email: string | null | undefined): string | null {
  const value = (email || "").trim().toLowerCase()
  return value.includes("@") ? value : null
}

/**
 * Phones that answered STOP to an SMS of this organization (the inbound SMS
 * webhook writes them as an organization-wide opt-out), as `phoneKey`s, so
 * «+994 50 …» and «050 …» are the same number.
 */
export async function smsStoppedPhones(orgId: string): Promise<Set<string>> {
  const rows = await prisma.surveyUnsubscribe.findMany({
    where: { organizationId: orgId, surveyId: null, phone: { not: null } },
    select: { phone: true },
  })
  const keys = new Set<string>()
  for (const row of rows) {
    const key = phoneKey(row.phone)
    if (key) keys.add(key)
  }
  return keys
}
