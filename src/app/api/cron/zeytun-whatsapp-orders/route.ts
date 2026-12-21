import { after, NextRequest, NextResponse } from "next/server"
import type { PrismaClient } from "@prisma/client"

import { requireCronAuth } from "@/lib/cron-auth"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { aiKeyOrRefusal, isAiUnavailable } from "@/lib/ai/gateway"
import { notifyConversationNeedsPerson } from "@/lib/inbox/escalation"
import { sendConversationReply } from "@/lib/inbox/send-conversation-reply"
import { announceCallOrder } from "@/lib/pharmacy-orders/manager-notice"
import { CHAT_ORDER_QUIET_MS, CHAT_ORDER_RETRY_MS, runChatOrders, type ChatOrderAgentDeps, type ChatOrderHost } from "@/lib/pharmacy-orders/whatsapp-orders/agent"
import { readChatOrderPhoto } from "@/lib/pharmacy-orders/whatsapp-orders/photo"
import { geminiChatModel } from "@/lib/pharmacy-orders/whatsapp-orders/model"
import { lineHosts } from "@/lib/voice-agent/pharmacy/line-order-organizations"
import { lineCompany } from "@/lib/voice-agent/pharmacy/zeytun-line-speech"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const db = prisma as unknown as PrismaClient

function deps(host: ChatOrderHost): ChatOrderAgentDeps {
  return {
    db,
    host,
    company: async (organizationId) => lineCompany((await runWithTenant(organizationId, () => db.organization.findUnique({
      where: { id: organizationId }, select: { settings: true } })))?.settings),
    // The order organization's Gemini key — its own or the platform's — and its journal.
    model: async (organizationId) => {
      const access = await aiKeyOrRefusal(organizationId, "gemini", "whatsapp-orders")
      if (isAiUnavailable(access)) {
        console.warn("[whatsapp-orders] no model", JSON.stringify({ reason: access.reason }))
        return null
      }
      return geminiChatModel(access)
    },
    reply: (input) => runWithTenant(input.organizationId, async () => (await sendConversationReply({
      organizationId: input.organizationId, channel: "whatsapp", to: input.to, body: input.body,
      conversationId: input.conversationId, channelConfigId: input.channelConfigId, contactId: input.contactId, leadId: input.leadId,
      extraMetadata: { aiAutoReply: true, pharmacyChatOrder: true },
    })).success),
    announce: (organizationId, providerCallId) => announceCallOrder(db, organizationId, providerCallId),
    needsPerson: (organizationId, conversationId) => notifyConversationNeedsPerson({ orgId: organizationId, conversationId, platform: "whatsapp" }),
    photo: (organizationId, mediaUrl) => readChatOrderPhoto(organizationId, mediaUrl),
  }
}

/**
 * Every line's organization in turn. The webhook hands over a pharmacy's answer on any organization's number
 * (review.ts); while only the first line's chats were read here, the second one's pharmacy wrote a correction
 * and nobody answered it (found 2026-12-14, the demo organization's line).
 */
async function run() {
  const results = []
  for (const host of await lineHosts()) {
    const result = await runChatOrders(deps(host as unknown as ChatOrderHost)).catch((error: unknown) => {
      console.error("[whatsapp-orders] run failed", error instanceof Error ? error.name : typeof error)
      return { status: "failed" as const, turns: [], waiting: 0 }
    })
    if (result.status !== "ran") console.warn("[whatsapp-orders] run", JSON.stringify({ status: result.status }))
    results.push(result)
  }
  const worst = results.find((result) => result.status === "failed") ?? results.find((result) => result.status === "ran") ?? results[0]
  return { status: worst.status, turns: results.flatMap((result) => result.turns), waiting: results.reduce((sum, result) => sum + result.waiting, 0) }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms + 500))
const toRetry = (result: Awaited<ReturnType<typeof run>>) => result.turns.some((turn) => turn.status === "retrying")

/**
 * A message that came while its chat was being answered (owner's trial, 2026-11-29: three of them waited
 * for the quarter-hour): the chat is answered again once it is quiet, a few passes at most. A chat the model
 * gave no answer to is answered again a minute later (CHAT_ORDER_RETRY_MS) — also when messages of other
 * chats are answered in between; a run that did not live to do it leaves it to the quarter-hour.
 */
async function runTheRest(result: Awaited<ReturnType<typeof run>>) {
  let retryAt: number | null = null
  for (let pass = 0; pass < 5; pass++) {
    if (toRetry(result)) retryAt = Date.now() + CHAT_ORDER_RETRY_MS
    if (result.waiting > 0) await pause(CHAT_ORDER_QUIET_MS)
    else if (retryAt !== null) await pause(Math.max(0, retryAt - Date.now()))
    else return
    if (retryAt !== null && Date.now() >= retryAt) retryAt = null
    result = await run()
  }
}

/**
 * Orders written in WhatsApp (lib/pharmacy-orders/whatsapp-orders): the webhook pokes this route in
 * the jobs process for every message (`poke=1`, answered at once; the agent then waits for the chat
 * to go quiet), and cron runs it every quarter of an hour for a poke that did not arrive.
 */
export async function POST(req: NextRequest) {
  const cronError = requireCronAuth(req)
  if (cronError) return cronError
  if (req.nextUrl.searchParams.get("poke") === "1") {
    after(async () => {
      await pause(CHAT_ORDER_QUIET_MS)
      await runTheRest(await run())
    })
    return NextResponse.json({ status: "queued" }, { status: 202 })
  }
  const result = await run()
  if (result.waiting > 0 || toRetry(result)) after(() => runTheRest(result))
  return NextResponse.json({ status: result.status, turns: result.turns.map((turn) => turn.status) })
}
