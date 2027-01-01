import { prisma } from "@/lib/prisma"
import { isManagerOrAbove } from "@/lib/constants"
import { orgRoleReach } from "@/lib/role-access-server"

type OwnershipCondition = Record<string, unknown>

/** Everybody under this person by «Rəhbəri» on the user card, and under them, and so on. */
async function peopleUnder(orgId: string, userId: string): Promise<string[]> {
  const found = new Set<string>()
  let level = [userId]
  while (level.length > 0 && found.size < 1000) {
    const people: Array<{ id: string }> = await prisma.user.findMany({
      where: { organizationId: orgId, managerId: { in: level } }, select: { id: true },
    })
    level = people.map((person) => person.id).filter((id) => id !== userId && !found.has(id))
    for (const id of level) found.add(id)
  }
  return [...found]
}

/**
 * Apply record-level sharing rules to a Prisma where clause.
 * Admin/Manager see everything. Others see own records + shared via rules, and as
 * far as the administrator set for their role on «Rollar» (role-access.ts).
 */
export function applyRecordFilter<TWhere extends object>(
  orgId: string,
  userId: string,
  role: string,
  entityType: string,
  baseWhere: TWhere,
): Promise<TWhere>
export async function applyRecordFilter(
  orgId: string,
  userId: string,
  role: string,
  entityType: string,
  baseWhere: object,
): Promise<object> {
  if (isManagerOrAbove(role)) return baseWhere

  // Company and Contact currently have no record-owner columns. They are
  // tenant-wide CRM reference data; RLS still enforces organization isolation.
  // Applying assignedTo/createdBy here would be invalid Prisma input and turn
  // both list endpoints into 500s for every non-manager.
  if (entityType === "company" || entityType === "contact") return baseWhere

  const reach = orgRoleReach(orgId, role)
  if (reach === "all") return baseWhere

  const rules = await prisma.sharingRule.findMany({
    where: { organizationId: orgId, entityType, isActive: true },
  })

  // Default: see own records (assigned or created). Ownerless deals and
  // tickets remain shared intake queues. Agents must be able to see an
  // unassigned ticket before the atomic "take next" action can claim it;
  // ownerless leads remain manager-only because the SMM load balancer assigns
  // those before sales users may work them.
  // Lead and Deal have an owner (`assignedTo`) but no `createdBy` column.
  // Passing `createdBy` to Prisma makes their list endpoints fail at runtime.
  // Manual lead creation assigns the creator as owner, so ownership filtering
  // remains intact without referencing a phantom field.
  const ownershipConditions = (ownerIds: string | string[]) => {
    const assignedTo = Array.isArray(ownerIds)
      ? { assignedTo: { in: ownerIds } }
      : { assignedTo: ownerIds }
    if (entityType === "lead") {
      return [assignedTo]
    }
    if (entityType === "deal") {
      return Array.isArray(ownerIds)
        ? [assignedTo]
        : [assignedTo, { assignedTo: null }]
    }
    const createdBy = Array.isArray(ownerIds)
      ? { createdBy: { in: ownerIds } }
      : { createdBy: ownerIds }
    return entityType === "ticket" && !Array.isArray(ownerIds)
      ? [assignedTo, createdBy, { assignedTo: null }]
      : [assignedTo, createdBy]
  }

  const orConditions: OwnershipCondition[] = ownershipConditions(userId)

  if (reach === "team") {
    const team = await peopleUnder(orgId, userId)
    if (team.length > 0) orConditions.push({ OR: ownershipConditions(team) })
  }

  const applyOwnershipConditions = () => {
    // Prisma's `OR` is a single object key. Spreading the ownership filter over
    // a search query would replace its existing `OR` and silently discard the
    // search predicates. Preserve both as an explicit conjunction.
    if (Object.prototype.hasOwnProperty.call(baseWhere, "OR")) {
      return { AND: [baseWhere, { OR: orConditions }] }
    }
    return { ...baseWhere, OR: orConditions }
  }

  if (rules.length === 0) {
    return applyOwnershipConditions()
  }

  for (const rule of rules) {
    if (rule.ruleType === "all") {
      return baseWhere // Full access for everyone
    }
    if (rule.ruleType === "role" && rule.targetRole === role) {
      if (rule.sourceRole) {
        const sourceUsers = await prisma.user.findMany({
          where: { organizationId: orgId, role: rule.sourceRole },
          select: { id: true },
        })
        const sourceIds = sourceUsers.map((user: { id: string }) => user.id)
        orConditions.push({ OR: ownershipConditions(sourceIds) })
      }
    }
  }

  return applyOwnershipConditions()
}
