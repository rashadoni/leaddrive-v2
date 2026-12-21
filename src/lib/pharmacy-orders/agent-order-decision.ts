import { AGENT_LANGUAGE_SELECT, agentLanguage } from "@/lib/mtm/agent-language"
import { MTM_TEAM_MESSAGES_PUSH_CHANNEL, notifyAgents, pushBody } from "@/lib/mtm/push-notify"
import { taskNoticeLocale } from "@/lib/mtm/task-assigned-notify"
import { agentOrderDecidedNotice } from "@/lib/notifications/agent-order-text"
import { prisma } from "@/lib/prisma"

/**
 * The agent hears what became of the order he sent: a line in the app's bell
 * and a push, in the language of his app. The push names no client — it shows
 * on a locked screen; the bell does.
 */
export async function tellAgentOfDecision(orgId: string, agentId: string, order: { id: string; label: string; client: string;
  decision: "confirmed" | "rejected"; in1c: boolean; reason: string | null }): Promise<void> {
  const agent = await prisma.mtmAgent.findFirst({ where: { id: agentId, organizationId: orgId }, select: AGENT_LANGUAGE_SELECT })
  if (!agent) return
  const words = agentOrderDecidedNotice(order)(taskNoticeLocale(agentLanguage(agent)))
  await prisma.mtmNotification.create({ data: { organizationId: orgId, agentId, type: "info", title: words.title, body: words.message,
    metadata: { domain: "order", event: "order_decided", orderId: order.id } } })
  void notifyAgents({
    client: prisma, organizationId: orgId, agentIds: [agentId], title: words.title, body: pushBody(order.reason?.trim() ?? ""),
    data: { target: "Orders", channel: MTM_TEAM_MESSAGES_PUSH_CHANNEL, orderId: order.id }, channelId: MTM_TEAM_MESSAGES_PUSH_CHANNEL,
  }).catch((error) => console.warn("[agent-orders] push failed", error instanceof Error ? error.name : typeof error))
}
