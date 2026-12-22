import { NextResponse } from "next/server"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { userOpensModule } from "@/lib/user-module-access"
import {
  mergeUnansweredAlertInput,
  readUnansweredAlertSettings,
  type UnansweredAlertSettings,
} from "@/lib/inbox/unanswered-alert"

/**
 * «Клиент без ответа N минут» — the organization's one setting (src/lib/inbox/unanswered-alert).
 *
 * GET  — the setting and the people who can be told: working, with Omni-Channel open to them; for each,
 *        whether the employees' bot will bring them the card with «Götür» (they linked their Telegram);
 *        and whether the organization keeps business hours at all — without them «only in business
 *        hours» means «always».
 * PUT  — only the keys that were sent change. The people named must be among those above: a notice
 *        to somebody who cannot open the inbox would be written and shown to nobody.
 *
 * Under `settings` (read / write): it decides who is told about customers, not what a customer gets.
 * Stored with `jsonb_set` under UNANSWERED_SETTINGS_KEY, so a neighbour key saved at the same moment survives.
 */

type Person = { id: string; name: string | null; role: string; hiddenModules: unknown }

type InboxPerson = { id: string; name: string; role: string; telegram: boolean }

async function inboxPeople(organizationId: string): Promise<InboxPerson[]> {
  const [people, linked]: [Person[], Array<{ userId: string }>] = await Promise.all([
    prisma.user.findMany({
      where: { organizationId, isActive: true, role: { not: "reviewer" } },
      select: { id: true, name: true, role: true, hiddenModules: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    prisma.telegramStaffLink.findMany({ where: { organizationId, bot: { isActive: true } }, select: { userId: true } }),
  ])
  const withTelegram = new Set(linked.map((link) => link.userId))
  return people
    .filter((person) => userOpensModule(person, "omnichannel"))
    .map((person) => ({ id: person.id, name: (person.name ?? "").trim(), role: person.role, telegram: withTelegram.has(person.id) }))
}

/** Whether any hours are kept: with none, every hour is a business hour. */
async function keepsHours(organizationId: string): Promise<boolean> {
  return (await prisma.businessHours.count({ where: { organizationId, isActive: true } })) > 0
}

async function stored(organizationId: string): Promise<UnansweredAlertSettings | null> {
  const organization = await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })
  return organization ? readUnansweredAlertSettings(organization.settings) : null
}

export const GET = withRlsAuth("settings", "read", async (_req, auth) => {
  const settings = await stored(auth.orgId)
  if (!settings) return NextResponse.json({ error: "Organization not found" }, { status: 404 })
  const [people, hours] = await Promise.all([inboxPeople(auth.orgId), keepsHours(auth.orgId)])
  return NextResponse.json({ data: { settings, people, hours: { configured: hours } } })
})

export const PUT = withRlsAuth("settings", "write", async (req, auth) => {
  const current = await stored(auth.orgId)
  if (!current) return NextResponse.json({ error: "Organization not found" }, { status: 404 })
  const merged = mergeUnansweredAlertInput(current, await req.json().catch(() => null), new Date())
  if (!merged.ok) return NextResponse.json({ error: "Invalid setting", code: "INVALID", ...merged.error }, { status: 400 })

  const people = await inboxPeople(auth.orgId)
  const known = new Set(people.map((person) => person.id))
  if (merged.value.people.some((id) => !known.has(id))) {
    return NextResponse.json({ error: "A chosen person cannot open the inbox", code: "PERSON_UNKNOWN", field: "people" }, { status: 400 })
  }
  if (merged.value.second && !known.has(merged.value.second.userId)) {
    return NextResponse.json({ error: "The second person cannot open the inbox", code: "PERSON_UNKNOWN", field: "second" }, { status: 400 })
  }

  const count = await prisma.$executeRaw`
    UPDATE organizations
    SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{inboxUnansweredAlert}', ${JSON.stringify(merged.value)}::jsonb, true)
    WHERE id = ${auth.orgId}
  `
  if (count !== 1) return NextResponse.json({ error: "Organization not found" }, { status: 404 })
  await logAudit(auth.orgId, "update", "organization", auth.orgId, "inbox unanswered alert", {
    userId: auth.userId, oldValue: current, newValue: merged.value,
  })
  return NextResponse.json({ data: { settings: merged.value, people, hours: { configured: await keepsHours(auth.orgId) } } })
})
