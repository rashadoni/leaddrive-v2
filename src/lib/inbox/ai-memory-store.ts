/**
 * Reads what the inbox AI remembers of a conversation (rules — lib/inbox/ai-memory).
 *
 * Both live reply paths call this and nothing else: the reply engine of the social channels
 * (lib/social/ai-autoreply `generateChannelAiReply`) and the WhatsApp assistant
 * (api/v1/webhooks/whatsapp `handleAiAutoReply`). A new path that writes to a customer as the inbox AI
 * reads the conversation here too, or its AI will not know what a colleague wrote an hour earlier.
 *
 * Every read names the organization: the conversation id alone is never the key.
 */
import { prisma } from "@/lib/prisma"
import { screenInboundCustomerTexts } from "@/lib/ai/inbound-screen"
import { messageForModel } from "@/lib/inbox/message-for-model"
import {
  MEMORY_ROWS,
  readAiMemorySetting,
  rememberConversation,
  type ConversationMemory,
  type MemoryRow,
} from "@/lib/inbox/ai-memory"

/** Whether this organization's AI remembers customers. Any failed read is «no»: the reply goes as it always did. */
export async function aiMemoryEnabled(organizationId: string): Promise<boolean> {
  try {
    const organization = await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })
    return readAiMemorySetting(organization?.settings).enabled
  } catch {
    return false
  }
}

/**
 * The conversation for the reply to `current`, or null — the switch is off, the conversation has no
 * stored message yet, or it could not be read. Null means «answer as before», never «answer nothing».
 */
export async function loadConversationMemory(input: {
  organizationId: string
  conversationId: string | null | undefined
  /** The customer message being answered. */
  current: string
}): Promise<ConversationMemory | null> {
  const { organizationId, conversationId } = input
  if (!conversationId) return null
  if (!(await aiMemoryEnabled(organizationId))) return null
  try {
    const rows: MemoryRow[] = await prisma.channelMessage.findMany({
      where: { organizationId, conversationId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: MEMORY_ROWS,
      select: { direction: true, body: true, status: true, metadata: true, createdAt: true },
    })
    if (rows.length === 0) return null
    return rememberConversation([...rows].reverse(), input.current, {
      render: (row) => messageForModel(row.body ?? "", row.metadata),
      withheld: (text) => !screenInboundCustomerTexts([text]).allowed,
    })
  } catch (error) {
    console.error("[ai-memory] the conversation could not be read:", error instanceof Error ? error.message : error)
    return null
  }
}
