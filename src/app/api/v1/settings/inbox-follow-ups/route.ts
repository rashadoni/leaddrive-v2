import { NextResponse } from "next/server"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import {
  FOLLOW_UP_CHANNELS,
  mergeFollowUpInput,
  readFollowUpRule,
  type FollowUpChannel,
  type FollowUpRule,
} from "@/lib/inbox/follow-ups"

/**
 * «Susan müştərilər» — the organization's one rule of reminders to a customer who went silent after our
 * answer (src/lib/inbox/follow-ups).
 *
 * GET  — the rule, and which of the channels the organization has connected: a reminder cannot go on a
 *        channel nobody connected, and the screen says so instead of offering it.
 * PUT  — only the keys that were sent change; the moment each channel was switched on is the server's.
 *
 * Under `settings` (read / write): it decides what customers are sent by themselves. Stored with
 * `jsonb_set` under its own key, so a neighbour key saved at the same moment survives.
 */

/** TikTok conversations come through the Chatwoot bridge or TikTok's own messaging; both are «tiktok» here. */
const CHANNEL_OF_PAGE: Record<string, FollowUpChannel> = {
  whatsapp: "whatsapp", instagram: "instagram", facebook: "facebook", telegram: "telegram", tiktok: "tiktok", chatwoot: "tiktok",
}

async function connected(organizationId: string): Promise<FollowUpChannel[]> {
  const pages: Array<{ channelType: string }> = await prisma.channelConfig.findMany({
    where: { organizationId, isActive: true },
    select: { channelType: true },
  })
  const found = new Set(pages.map((page) => CHANNEL_OF_PAGE[page.channelType]).filter(Boolean))
  return FOLLOW_UP_CHANNELS.filter((channel) => found.has(channel))
}

async function stored(organizationId: string): Promise<{ rule: FollowUpRule; timeZone: string | null } | null> {
  const organization: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })
  if (!organization) return null
  const settings = organization.settings && typeof organization.settings === "object" && !Array.isArray(organization.settings)
    ? organization.settings as Record<string, unknown>
    : {}
  return { rule: readFollowUpRule(settings), timeZone: typeof settings.timezone === "string" && settings.timezone ? settings.timezone : null }
}

export const GET = withRlsAuth("settings", "read", async (_req, auth) => {
  const current = await stored(auth.orgId)
  if (!current) return NextResponse.json({ error: "Organization not found" }, { status: 404 })
  return NextResponse.json({ data: { rule: current.rule, connected: await connected(auth.orgId), timeZone: current.timeZone } })
})

export const PUT = withRlsAuth("settings", "write", async (req, auth) => {
  const current = await stored(auth.orgId)
  if (!current) return NextResponse.json({ error: "Organization not found" }, { status: 404 })
  const merged = mergeFollowUpInput(current.rule, await req.json().catch(() => null), new Date())
  if (!merged.ok) return NextResponse.json({ error: "Invalid rule", code: "INVALID", ...merged.error }, { status: 400 })

  const count = await prisma.$executeRaw`
    UPDATE organizations
    SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{inboxFollowUps}', ${JSON.stringify(merged.value)}::jsonb, true)
    WHERE id = ${auth.orgId}
  `
  if (count !== 1) return NextResponse.json({ error: "Organization not found" }, { status: 404 })
  await logAudit(auth.orgId, "update", "organization", auth.orgId, "inbox follow-up rule", {
    userId: auth.userId, oldValue: current.rule, newValue: merged.value,
  })
  return NextResponse.json({ data: { rule: merged.value, connected: await connected(auth.orgId), timeZone: current.timeZone } })
})
