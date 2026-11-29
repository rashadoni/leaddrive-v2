import type { PrismaClient } from "@prisma/client"

import { runWithTenant } from "@/lib/rls-context"

/**
 * The webhook's half of orders written in WhatsApp (agent.ts): the message is saved as usual, then
 * its conversation is marked pending for the order agent, and no other automatic reply runs for it.
 * The booking agent's deferred turn takes inbound rows nobody stamped (whatsapp-deferred-turn.ts):
 * this one is stamped, it is the order agent's.
 */
export async function handOverChatOrderMessage(db: PrismaClient, input: { organizationId: string; channelConfigId: string
  conversationId: string; messageId: string; receivedAt: Date }) {
  const orgId = input.organizationId
  await runWithTenant(orgId, async () => {
    await db.pharmacyChatSession.upsert({
      where: { organizationId_conversationId: { organizationId: orgId, conversationId: input.conversationId } },
      create: { organizationId: orgId, conversationId: input.conversationId, channelConfigId: input.channelConfigId, pendingAt: input.receivedAt },
      update: { channelConfigId: input.channelConfigId, pendingAt: input.receivedAt },
    })
    await db.channelMessage.updateMany({ where: { id: input.messageId, organizationId: orgId, deferredTurnAt: null }, data: { deferredTurnAt: new Date() } })
  })
}

/** The jobs process answers (pm2 leaddrive-v2-jobs, 127.0.0.1:3002); the minute's cron picks up a poke that did not arrive. */
export async function pokeChatOrderAgent(fetcher: typeof fetch = fetch) {
  const secret = process.env.CRON_SECRET
  if (!secret) return
  const port = process.env.JOBS_PORT?.trim() || "3002"
  await fetcher(`http://127.0.0.1:${port}/api/cron/zeytun-whatsapp-orders?poke=1`, {
    method: "POST", headers: { "x-cron-secret": secret }, signal: AbortSignal.timeout(3_000),
  }).catch(() => undefined)
}
