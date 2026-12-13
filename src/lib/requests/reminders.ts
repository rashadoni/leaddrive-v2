/**
 * «Bir gün cavab yoxdursa, xatırlat»: a step nobody has answered for a day asks
 * its people again, once a day and no more than three times. Runs on the
 * ten-minute commitment tick; a kind may switch it off.
 */
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { notifyStep } from "@/lib/requests/notify"

const DAY_MS = 24 * 3600_000
export const REMINDERS_MAX = 3

export async function runRequestReminders(now: Date = new Date()): Promise<{ reminded: number }> {
  const before = new Date(now.getTime() - DAY_MS)
  const due = await runWithRlsBypass(async () =>
    prisma.approvalStep.findMany({
      where: {
        status: "active", reminders: { lt: REMINDERS_MAX }, activatedAt: { lte: before }, OR: [{ remindedAt: null }, { remindedAt: { lte: before } }],
        request: { status: "pending", remindDaily: true }, organization: { isActive: true },
      },
      orderBy: { activatedAt: "asc" },
      take: 100,
      select: { id: true, organizationId: true, requestId: true, reminders: true },
    }),
  ) as Array<{ id: string; organizationId: string; requestId: string; reminders: number }>
  let reminded = 0
  for (const step of due) {
    await runWithTenant(step.organizationId, async () => {
      // taken before it is sent: two passes ask once
      const taken = await prisma.approvalStep.updateMany({ where: { id: step.id, organizationId: step.organizationId, status: "active", reminders: step.reminders }, data: { reminders: step.reminders + 1, remindedAt: now } })
      if (taken.count !== 1) return
      await prisma.approvalEvent.create({ data: { organizationId: step.organizationId, requestId: step.requestId, kind: "reminded", createdAt: now } })
      await notifyStep(step.organizationId, step.requestId, { reminder: true, now })
      reminded += 1
    })
  }
  return { reminded }
}
