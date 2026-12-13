import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { withJobLease } from "@/lib/cron/job-lease"
import { notifyProduction } from "@/lib/manufacturing/notify"
import { productionNumber } from "@/lib/manufacturing/order-state"
import { dayOf } from "@/lib/manufacturing/orders"
import { dayIn } from "@/lib/manufacturing/settings"

/**
 * Orders whose day has passed while they are still being made: the foreman and
 * the deal's owner are told once. Moving the date clears the mark, and the new
 * date is judged anew. Runs on the hourly procurement tick — no crontab line of
 * its own.
 */
const BATCH = 200

type Row = {
  id: string; organizationId: string; seq: number; name: string; dueDate: Date; masterId: string | null; createdById: string | null
  deal: { assignedTo: string | null } | null; organization: { settings: unknown }
}

export async function runProductionOverdueJob(now = new Date()) {
  return withJobLease({ name: "manufacturing-overdue", ttlMs: 10 * 60_000 }, () => runWithRlsBypass(async () => {
    const due: Row[] = await prisma.productionOrder.findMany({
      // The organization's own day decides below; no calendar is ahead of UTC by more than one.
      where: { status: { in: ["planned", "in_work"] }, overdueNotifiedAt: null, dueDate: { lte: now } },
      select: {
        id: true, organizationId: true, seq: true, name: true, dueDate: true, masterId: true, createdById: true,
        deal: { select: { assignedTo: true } }, organization: { select: { settings: true } },
      },
      orderBy: { dueDate: "asc" },
      take: BATCH,
    })
    let told = 0
    for (const order of due) {
      const day = dayOf(order.dueDate)
      if (day >= dayIn(order.organization.settings, now)) continue
      // Compare-and-set: a date moved or an order finished meanwhile wins.
      const claimed = await prisma.productionOrder.updateMany({
        where: { id: order.id, overdueNotifiedAt: null, status: { in: ["planned", "in_work"] }, dueDate: order.dueDate },
        data: { overdueNotifiedAt: now },
      })
      if (claimed.count !== 1) continue
      told += 1
      await prisma.productionOrderEvent.create({ data: { organizationId: order.organizationId, orderId: order.id, type: "overdue", data: { due: day } } })
      await notifyProduction({
        orgId: order.organizationId, orderId: order.id,
        recipients: [order.masterId ?? order.createdById, order.deal?.assignedTo],
        event: { kind: "order.overdue", number: productionNumber(order.seq), name: order.name, due: day },
      })
    }
    return { checked: due.length, told }
  }))
}
