import { prisma } from "@/lib/prisma"
import { checkPermission, type Role } from "@/lib/permissions"
import { userOpensModule } from "@/lib/user-module-access"

export interface WorkshopPerson { id: string; name: string; mayManage: boolean }

/**
 * Whom work can be given to: the people of the organization who can open the
 * module — not hidden in their card and readable by their role. Somebody else
 * would get a stage they have no screen to finish on.
 */
export async function workshopPeople(orgId: string): Promise<WorkshopPerson[]> {
  const users: { id: string; name: string | null; email: string; role: string | null; hiddenModules: unknown }[] = await prisma.user.findMany({
    where: { organizationId: orgId, isActive: true, role: { not: "reviewer" } },
    select: { id: true, name: true, email: true, role: true, hiddenModules: true },
    orderBy: { name: "asc" },
  })
  return users
    .filter((user) => userOpensModule(user, "manufacturing") && checkPermission(user.role as Role, "manufacturing", "read"))
    .map((user) => ({ id: user.id, name: user.name || user.email, mayManage: checkPermission(user.role as Role, "manufacturing", "write") }))
}

/** Names of people an order mentions, the ones who left included. */
export async function namesOf(orgId: string, ids: Iterable<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set([...ids].filter((id): id is string => !!id))]
  if (wanted.length === 0) return new Map()
  const users: { id: string; name: string | null; email: string }[] = await prisma.user.findMany({
    where: { organizationId: orgId, id: { in: wanted } },
    select: { id: true, name: true, email: true },
  })
  return new Map(users.map((user) => [user.id, user.name || user.email]))
}
