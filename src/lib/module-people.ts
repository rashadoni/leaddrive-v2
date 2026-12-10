import type { Prisma } from "@prisma/client"
import { userOpensModule, type UserHideableId } from "@/lib/user-module-access"

/**
 * The people of an organization who can open a module: an administrator always, anyone else
 * unless the module is hidden in their user card (userOpensModule). Every people list a section
 * offers — an assignee, a board's members, a deal's owner — is narrowed to them when its caller
 * names the module (owner, 2026-12-10: «если кому-то из пользователей не добавлено доски, то не
 * должен быть виден там; это также касается других модулей»).
 *
 * Read in the database's own terms and filtered here, so the rule is the one the sidebar and the
 * user card use — not a second spelling of it in SQL.
 */
export async function idsOpeningModule(
  db: Pick<Prisma.TransactionClient, "user">,
  organizationId: string,
  module: UserHideableId,
): Promise<string[]> {
  const people = await db.user.findMany({
    where: { organizationId },
    select: { id: true, role: true, hiddenModules: true },
  })
  return people.filter((person: { id: string; role: string | null; hiddenModules: unknown }) => userOpensModule(person, module)).map((person: { id: string }) => person.id)
}
