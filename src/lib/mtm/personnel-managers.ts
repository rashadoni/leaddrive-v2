/** Who runs Personnel of a company: its administrators and HR — for a notice that waits for any of them. */
import { Prisma } from "@prisma/client"
import { isPersonnelManager } from "@/lib/mtm/attendance-manager"

export async function personnelManagerIds(tx: Prisma.TransactionClient, organizationId: string, exceptUserId: string | null = null): Promise<string[]> {
  const users = await tx.user.findMany({
    where: { organizationId, isActive: true, anonymizedAt: null, platformSupport: false, ...(exceptUserId ? { id: { not: exceptUserId } } : {}), OR: [{ role: { in: ["admin", "superadmin"] } }, { mtmAttendanceAll: true }] },
    orderBy: { id: "asc" }, take: 100, select: { id: true, role: true, hiddenModules: true, mtmAttendanceAll: true },
  })
  return users.filter((user) => isPersonnelManager(user)).map((user) => user.id)
}
