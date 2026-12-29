/** Papers of suppliers that run out within a month: whoever works purchases is told once per paper, in the morning. */
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { zoneDay } from "@/lib/sequence-touch-digest"
import { notifyProcurement, purchasersOf } from "@/lib/procurement/notify"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { EXPIRING_DAYS } from "./rules"

/** Runs under the bypass of the tick. */
export async function tellPapersExpiring(now: Date): Promise<number> {
  const rows: { id: string; organizationId: string; supplierId: string; validUntil: Date | null }[] = await prisma.procurementSupplierPaper.findMany({
    where: { validUntil: { lte: new Date(now.getTime() + EXPIRING_DAYS * 86_400_000) }, acceptedAt: { not: null }, expiryToldAt: null }, orderBy: { validUntil: "asc" }, take: 200, select: { id: true, organizationId: true, supplierId: true, validUntil: true },
  })
  let told = 0
  for (const one of rows) {
    try {
      await runWithTenant(one.organizationId, async () => {
        const [org, supplier] = await Promise.all([prisma.organization.findUnique({ where: { id: one.organizationId }, select: { settings: true } }), prisma.company.findFirst({ where: { id: one.supplierId, organizationId: one.organizationId }, select: { name: true } })])
        const hour = zoneDay(now, organizationTimezone(org?.settings) ?? "Asia/Baku").hour
        if (hour < 9 || hour >= 12) return
        const claimed = await prisma.procurementSupplierPaper.updateMany({ where: { id: one.id, expiryToldAt: null }, data: { expiryToldAt: now } })
        if (claimed.count !== 1) return
        told += 1
        const [year, month, day] = one.validUntil!.toISOString().slice(0, 10).split("-")
        await notifyProcurement({ orgId: one.organizationId, recipients: await purchasersOf(one.organizationId), entityType: "procurement_supplier", entityId: one.supplierId, event: { kind: "paper.expiring", supplier: supplier?.name ?? "—", date: `${day}.${month}.${year}` } })
      })
    } catch (error) { console.error("[supplier-papers] notice failed", error instanceof Error ? error.name : typeof error) }
  }
  return told
}
