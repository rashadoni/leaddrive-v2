import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { applyRecordFilter } from "@/lib/sharing-rules"

/**
 * The deal a converted lead became (owner 2026-12-14: lead → deal → quote «чтоб я не бегал между
 * разделами»). The lead's page said «converted» and nothing more: the deal had to be looked for in
 * «Сделки» by name.
 *
 * The lead holds no link to its deal; the conversion's own journal row names it (`convertLeadToDealCommand`,
 * action «convert»), so leads converted before this day have their link too. Only a deal the reader may
 * open is named; a deleted one is nobody's link.
 */
export async function readConvertedDeal(
  actor: { organizationId: string; userId: string; role: Role },
  lead: { id: string; status: string },
): Promise<{ id: string; name: string } | null> {
  const { organizationId, userId, role } = actor
  if (lead.status !== "converted" || !checkPermission(role, "deals", "read", orgRoleAccess(organizationId))) return null
  const entry = await prisma.auditLog.findFirst({
    where: { organizationId, entityType: "lead", entityId: lead.id, action: "convert" },
    orderBy: { createdAt: "desc" },
    select: { newValue: true },
  })
  const dealId = (entry?.newValue as { dealId?: unknown } | null)?.dealId
  if (typeof dealId !== "string") return null
  const where = await applyRecordFilter(organizationId, userId, role, "deal", { id: dealId, organizationId }) as Prisma.DealWhereInput
  return prisma.deal.findFirst({ where, select: { id: true, name: true } })
}
