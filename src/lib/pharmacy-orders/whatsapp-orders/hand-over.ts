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
      // The first message handed over starts the chat for the agent: what was written before it (a booking,
      // a manager's answer days ago) is not this order's, and not «a person already answered» (2026-11-29).
      create: { organizationId: orgId, conversationId: input.conversationId, channelConfigId: input.channelConfigId,
        pendingAt: input.receivedAt, orderStartedAt: input.receivedAt },
      update: { channelConfigId: input.channelConfigId, pendingAt: input.receivedAt },
    })
    await db.channelMessage.updateMany({ where: { id: input.messageId, organizationId: orgId, deferredTurnAt: null }, data: { deferredTurnAt: new Date() } })
  })
}

/** The jobs process answers (pm2 leaddrive-v2-jobs, 127.0.0.1:3002); the minute's cron picks up a poke that did not arrive. */
export async function pokeChatOrderAgent(fetcher: typeof fetch = fetch) {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    console.warn("[whatsapp-orders] poke skipped: no CRON_SECRET")
    return
  }
  const port = process.env.JOBS_PORT?.trim() || "3002"
  const answer = await fetcher(`http://127.0.0.1:${port}/api/cron/zeytun-whatsapp-orders?poke=1`, {
    method: "POST", headers: { "x-cron-secret": secret }, signal: AbortSignal.timeout(3_000),
  }).catch((error: unknown) => error instanceof Error ? error.name : "failed")
  console.log("[whatsapp-orders] handed over", JSON.stringify({ poke: typeof answer === "string" ? answer : answer.status }))
}
