/** On the tick of the askings: an information request whose day is over is closed and its author told; a silent supplier is reminded by the same rules as about prices. */
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { zoneDay } from "@/lib/sequence-touch-digest"
import { notifyProcurement } from "@/lib/procurement/notify"
import { reminderDue } from "@/lib/procurement/inquiry/rules"
import { infoNumber } from "./rules"
import { writeAboutInfo, zoneOf } from "./store"

export async function runInfoRequests(now: Date): Promise<void> {
  const over: { id: string; organizationId: string; seq: number; createdById: string | null }[] = await prisma.procurementInfoRequest.findMany({ where: { status: "open", dueAt: { lte: now } }, take: 100, orderBy: { dueAt: "asc" }, select: { id: true, organizationId: true, seq: true, createdById: true } })
  for (const one of over) {
    try {
      await runWithTenant(one.organizationId, async () => {
        if ((await prisma.procurementInfoRequest.updateMany({ where: { id: one.id, status: "open", dueAt: { lte: now } }, data: { status: "closed", closedAt: now } })).count !== 1) return
        const [asked, answered] = await Promise.all([prisma.procurementInfoInvite.count({ where: { infoId: one.id } }), prisma.procurementInfoInvite.count({ where: { infoId: one.id, answeredAt: { not: null } } })])
        await notifyProcurement({ orgId: one.organizationId, recipients: [one.createdById], entityType: "procurement_info", entityId: one.id, event: { kind: "info.ended", number: infoNumber(one.seq), answered, asked } })
      })
    } catch (error) { console.error("[info-requests] not closed", error instanceof Error ? error.name : typeof error) }
  }
  const silent: { id: string; organizationId: string; answeredAt: Date | null; declinedAt: Date | null; emailedAt: Date | null; remindedAt: Date | null; reminders: number; info: { status: string; dueAt: Date } }[] = await prisma.procurementInfoInvite.findMany({
    where: { answeredAt: null, declinedAt: null, emailedAt: { not: null }, reminders: { lt: 2 }, info: { status: "open", dueAt: { gt: now } } }, orderBy: { createdAt: "asc" }, take: 500,
    select: { id: true, organizationId: true, answeredAt: true, declinedAt: true, emailedAt: true, remindedAt: true, reminders: true, info: { select: { status: true, dueAt: true } } },
  })
  for (const one of silent.filter((invite) => reminderDue(invite, invite.info, now)).slice(0, 100)) {
    try {
      const { hour } = zoneDay(now, zoneOf((await prisma.organization.findUnique({ where: { id: one.organizationId }, select: { settings: true } }))?.settings))
      if (hour < 9 || hour >= 18) continue
      await runWithTenant(one.organizationId, async () => {
        // Claimed before the letter: two passes write once.
        const claimed = await prisma.procurementInfoInvite.updateMany({ where: { id: one.id, answeredAt: null, declinedAt: null, reminders: one.reminders, remindedAt: one.remindedAt }, data: { reminders: { increment: 1 }, remindedAt: now } })
        if (claimed.count === 1) await writeAboutInfo(one.organizationId, one.id, { reminder: true, now })
      })
    } catch (error) { console.error("[info-requests] not reminded", error instanceof Error ? error.name : typeof error) }
  }
}
