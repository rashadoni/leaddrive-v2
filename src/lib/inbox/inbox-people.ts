/**
 * The employees who can be named in an inbox rule — told about customers (lib/inbox/unanswered-alert) or
 * given a task about them (lib/inbox/follow-ups): working, with Omni-Channel open to them.
 *
 * `telegram` — whether the employees' bot reaches them.
 */
import { prisma } from "@/lib/prisma"
import { userOpensModule } from "@/lib/user-module-access"

type Row = { id: string; name: string | null; role: string; hiddenModules: unknown }

export type InboxPerson = { id: string; name: string; role: string; telegram: boolean }

export async function inboxPeople(organizationId: string): Promise<InboxPerson[]> {
  const [people, linked]: [Row[], Array<{ userId: string }>] = await Promise.all([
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
