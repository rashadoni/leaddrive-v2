import { prisma } from "@/lib/prisma"
import { getOrgModuleContext } from "@/lib/api-auth"
import { canNotifyEntityType, entityTypeHiddenFromUser } from "@/lib/notifications/access"
import { effectiveHiddenModules } from "@/lib/user-module-access"
import type { Role } from "@/lib/permissions"
import { discussionNoticeEntity, type DiscussionPerson, type DiscussionRecord } from "./model"

/**
 * The colleagues a discussion is open to: they work here, their role reads the record's section and nobody hid
 * it from them — the same gate the bell asks, so whoever can be called with @ will also see that they were. A
 * reviewer under an NDA reads the sections he was given, never what the staff say to each other.
 */
export async function discussionPeople(orgId: string, record: DiscussionRecord): Promise<DiscussionPerson[]> {
  const [users, context] = await Promise.all([
    prisma.user.findMany({
      where: { organizationId: orgId, isActive: true, anonymizedAt: null, role: { not: "reviewer" } },
      select: { id: true, name: true, role: true, hiddenModules: true },
      orderBy: { name: "asc" },
    }),
    getOrgModuleContext(orgId),
  ])
  const entity = discussionNoticeEntity(record)
  return (users as Array<{ id: string; name: string; role: string; hiddenModules: string[] }>)
    .filter((user) => canNotifyEntityType({ role: user.role as Role, ...context }, entity)
      && !entityTypeHiddenFromUser(entity, effectiveHiddenModules(user.role as Role, user.hiddenModules)))
    .map(({ id, name }) => ({ id, name }))
}
