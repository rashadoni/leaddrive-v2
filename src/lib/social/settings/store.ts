import { logAudit, prisma } from "@/lib/prisma"
import { loadPlaces } from "@/lib/social/findings/panel-store"
import type { PlaceStatus } from "@/lib/social/findings/places"
import { recipients, socialReaders } from "@/lib/social/people"
import { mergeComplaintNotice, readComplaintNotice, readReplyTone, type ComplaintNotice } from "./model"
import { REPLY_TONES, type ReplyTone } from "./options"

export interface SocialSettings {
  notice: Pick<ComplaintNotice, "enabled" | "mail" | "when"> & {
    people: Array<{ id: string; name: string }>
    /** Who is told as the setting stands. */
    gets: string[]
  }
  tone: ReplyTone | null
  places: Array<PlaceStatus & { place: string }>
  /** New records reach the legal list by themselves; `null` — the legal desk is not open to this person. */
  legal: boolean | null
}

const stored = async (organizationId: string): Promise<unknown> => ((await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })) as { settings: unknown } | null)?.settings ?? {}

export async function readSocialSettings(organizationId: string, viewer: { mayLegal: boolean }): Promise<SocialSettings> {
  const [settings, people, places, policy] = await Promise.all([
    stored(organizationId),
    socialReaders(organizationId),
    loadPlaces(organizationId),
    viewer.mayLegal ? prisma.socialLegalPolicy.findUnique({ where: { organizationId }, select: { enabled: true } }) as Promise<{ enabled: boolean } | null> : null,
  ])
  const { enabled, mail, when, people: chosen } = readComplaintNotice(settings)
  return {
    notice: { enabled, mail, when, people: people.map((person) => ({ id: person.id, name: person.name?.trim() || person.email })), gets: recipients(chosen, people).map((person) => person.id) },
    tone: readReplyTone(settings),
    places,
    // Without a policy of its own the company has the default one: on (getOrCreateLegalPolicy).
    legal: viewer.mayLegal ? policy?.enabled ?? true : null,
  }
}

/** { notice?, tone? } — one press changes one thing, and the neighbouring settings are not rewritten. */
export async function saveSocialSettings(organizationId: string, userId: string, body: unknown, now = new Date()): Promise<"ok" | "invalid" | "person_unknown"> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "invalid"
  const sent = body as Record<string, unknown>
  const keys = Object.keys(sent)
  if (!keys.length || keys.some((key) => key !== "notice" && key !== "tone")) return "invalid"
  const before = await stored(organizationId)
  const writes: Array<{ key: string; about: string; from: unknown; to: unknown }> = []
  if ("notice" in sent) {
    const current = readComplaintNotice(before)
    const next = mergeComplaintNotice(current, sent.notice, now)
    if (!next) return "invalid"
    if ("people" in (sent.notice as object)) {
      const known = new Set((await socialReaders(organizationId)).map((person) => person.id))
      if (next.people.some((id) => !known.has(id))) return "person_unknown"
    }
    writes.push({ key: "socialComplaintNotice", about: "complaint notice", from: current, to: next })
  }
  if ("tone" in sent) {
    if (sent.tone !== null && !(REPLY_TONES as readonly unknown[]).includes(sent.tone)) return "invalid"
    writes.push({ key: "socialReplyTone", about: "reply tone", from: readReplyTone(before), to: sent.tone })
  }
  for (const { key, about, from, to } of writes) {
    await prisma.$executeRaw`
      UPDATE "organizations" SET "settings" = jsonb_set(COALESCE("settings", '{}'::jsonb), ARRAY[${key}]::text[], ${JSON.stringify(to)}::jsonb, true)
       WHERE "id" = ${organizationId}`
    await logAudit(organizationId, "update", "organization", organizationId, `social monitoring: ${about}`, { oldValue: { value: from }, newValue: { value: to }, userId })
  }
  return "ok"
}
