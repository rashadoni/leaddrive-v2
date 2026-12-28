import { checkPermission } from "@/lib/permissions"
import { prisma } from "@/lib/prisma"

/** Who made the invoice, while they still work and read invoices; else the administrators and managers. */
export async function whoIsTold(orgId: string, createdBy: string | null): Promise<string[]> {
  const author: { id: string; role: string } | null = createdBy ? await prisma.user.findFirst({ where: { id: createdBy, organizationId: orgId, isActive: true }, select: { id: true, role: true } }) : null
  if (author && checkPermission(author.role as Parameters<typeof checkPermission>[0], "invoices", "read")) return [author.id]
  const others: { id: string }[] = await prisma.user.findMany({ where: { organizationId: orgId, isActive: true, role: { in: ["admin", "manager"] } }, select: { id: true } })
  return others.map((user) => user.id)
}
