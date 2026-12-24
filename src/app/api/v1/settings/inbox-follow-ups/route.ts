import { NextResponse } from "next/server"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { mergeFollowUpInput, readFollowUpRule, type FollowUpRule } from "@/lib/inbox/follow-ups"
import { followUpOptions, unknownInRule } from "@/lib/inbox/follow-ups-options"

/**
 * «Susan müştərilər» — the organization's one rule of reminders to a customer who went silent after our
 * answer (src/lib/inbox/follow-ups).
 *
 * GET  — the rule, and what it can be made of (lib/inbox/follow-ups-options): the channels the organization
 *        has connected, the WhatsApp templates that can go by themselves, the people a task can go to.
 * PUT  — only the keys that were sent change; the moment each channel and each late step was switched on is
 *        the server's. A template or a person the organization does not have is refused.
 *
 * Under `settings` (read / write): it decides what customers are sent by themselves. Stored with
 * `jsonb_set` under its own key, so a neighbour key saved at the same moment survives.
 */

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
  return NextResponse.json({ data: { rule: current.rule, timeZone: current.timeZone, ...(await followUpOptions(auth.orgId)) } })
})

export const PUT = withRlsAuth("settings", "write", async (req, auth) => {
  const current = await stored(auth.orgId)
  if (!current) return NextResponse.json({ error: "Organization not found" }, { status: 404 })
  const merged = mergeFollowUpInput(current.rule, await req.json().catch(() => null), new Date())
  if (!merged.ok) return NextResponse.json({ error: "Invalid rule", code: "INVALID", ...merged.error }, { status: 400 })
  const options = await followUpOptions(auth.orgId)
  const unknown = unknownInRule(merged.value, current.rule, options)
  if (unknown) return NextResponse.json({ error: "Invalid rule", code: "INVALID", ...unknown }, { status: 400 })

  const count = await prisma.$executeRaw`
    UPDATE organizations
    SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{inboxFollowUps}', ${JSON.stringify(merged.value)}::jsonb, true)
    WHERE id = ${auth.orgId}
  `
  if (count !== 1) return NextResponse.json({ error: "Organization not found" }, { status: 404 })
  await logAudit(auth.orgId, "update", "organization", auth.orgId, "inbox follow-up rule", {
    userId: auth.userId, oldValue: current.rule, newValue: merged.value,
  })
  return NextResponse.json({ data: { rule: merged.value, timeZone: current.timeZone, ...options } })
})
