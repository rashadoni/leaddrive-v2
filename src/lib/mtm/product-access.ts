import { prisma } from "@/lib/prisma"
import { expandVisibleProductGroupIds } from "@/lib/mtm/product-group-access"
import { resolveMtmRouteActor } from "@/lib/mtm/route-permissions"

/**
 * Which product groups a web user sees and which he manages. An administrator
 * sees and manages every group; anybody else sees the groups he is a member of
 * and manages those where he is a MANAGER — each with all its subgroups.
 *
 * Shared by the catalog's routes (`/api/v1/mtm/products…`), so the file a
 * user may download is decided by the same rule as the list he is shown.
 */
export async function resolveMtmProductAccess(auth: {
  orgId: string
  userId: string
  role: string
  agentId?: string | null
}) {
  const actor = await resolveMtmRouteActor(prisma, {
    organizationId: auth.orgId,
    userId: auth.userId,
    webRole: auth.role,
    agentId: auth.agentId,
  })
  if (!actor) return null

  const groups = await prisma.mtmProductGroup.findMany({
    // The planograms' group is kept by the planogram section: not listed, not editable here.
    // A group switched off is a deleted one that the visit history still names.
    where: { organizationId: auth.orgId, systemKey: null, isActive: true },
    select: {
      id: true,
      parentId: true,
      members: {
        where: { agentId: actor.agentId ?? "__no_agent__" },
        select: { role: true },
      },
    },
  })
  const visibleIds = actor.role === "ADMIN"
    ? new Set(groups.map((group) => group.id))
    : expandVisibleProductGroupIds(groups.map((group) => ({
      id: group.id,
      parentId: group.parentId,
      hasDirectMembership: group.members.length > 0,
    })))
  const managedIds = actor.role === "ADMIN"
    ? visibleIds
    : expandVisibleProductGroupIds(groups.map((group) => ({
      id: group.id,
      parentId: group.parentId,
      hasDirectMembership: group.members.some((member) => member.role === "MANAGER"),
    })))
  return { actor, visibleIds, managedIds }
}

/**
 * May this user change the group's presentations — upload, delete, choose who
 * sees them? A manager's role, and the group in his scope.
 */
export function canManageMtmProductGroup(
  access: NonNullable<Awaited<ReturnType<typeof resolveMtmProductAccess>>>,
  groupId: string,
): boolean {
  return ["ADMIN", "MANAGER", "SUPERVISOR"].includes(access.actor.role) && access.managedIds.has(groupId)
}
