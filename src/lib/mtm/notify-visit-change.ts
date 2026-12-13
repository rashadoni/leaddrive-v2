/**
 * G (Creatio 10X roadmap — MTM Offline PWA) — push route-change events.
 *
 * When a MANAGER (or anyone other than the agent) reassigns or cancels a field
 * agent's visit, push the affected agent so their offline PWA / device learns
 * about the change. Reuses createNotification, which persists an in-app
 * notification AND fires a best-effort web push, in the agent's language. Silent (returns false) when the
 * agent has no CRM user (native-app-only) or when the actor IS the agent.
 */
import { prisma } from "@/lib/prisma"
import { visitChangeNotice } from "@/lib/notifications/crm-notice-text"
import { notifyInLanguage } from "@/lib/notifications/notify-in-language"

export type MtmVisitChange = "assigned" | "unassigned" | "cancelled"

/**
 * Notify the CRM user behind `agentId` about a visit change. Non-fatal: a
 * failure never breaks the mutation that triggered it. Returns true when a
 * notification was actually created.
 */
export async function notifyMtmAgentOfVisitChange(opts: {
  organizationId: string
  actorUserId: string | null
  agentId: string
  change: MtmVisitChange
  visitId: string
}): Promise<boolean> {
  try {
    const agent = await prisma.mtmAgent.findFirst({
      where: { id: opts.agentId, organizationId: opts.organizationId },
      select: { userId: true },
    })
    const userId = agent?.userId
    if (!userId) return false // native-app-only agent — no web push target
    if (userId === opts.actorUserId) return false // the agent changed it themselves

    await notifyInLanguage({
      organizationId: opts.organizationId,
      userId,
      type: opts.change === "cancelled" ? "warning" : "info",
      text: visitChangeNotice(opts.change),
      entityType: "mtm_visit",
      entityId: opts.visitId,
      push: true,
      kind: `mtm.visit.${opts.change}`,
    })
    return true
  } catch (e) {
    console.warn("[notifyMtmAgentOfVisitChange] failed (non-fatal):", e)
    return false
  }
}
