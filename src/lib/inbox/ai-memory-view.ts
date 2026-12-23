/**
 * «Что ИИ помнит» of one conversation, for the inbox panel, and «Yaddaşı sil».
 *
 * The employee is shown what the model reads, not a description of it: the very text of the summary
 * (lib/inbox/ai-memory-summary), how many of the conversation's messages the AI reads, and which kinds
 * of CRM facts stand in its card (lib/inbox/ai-memory-card — the panel beside this block already shows
 * the deal, the tasks and the path themselves).
 *
 * «Yaddaşı sil» deletes no message: the conversation stays in the inbox as it was. From that moment
 * the AI reads nothing written in it before — not as a message, not as a summary — and the task that
 * writes summaries never goes back there. The customer's card in the CRM is the company's own record
 * and stays.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { MEMORY_ROWS } from "@/lib/inbox/ai-memory"
import { aiMemoryEnabled, loadCustomerCard } from "@/lib/inbox/ai-memory-store"
import { forgottenMemory, readStoredMemory } from "@/lib/inbox/ai-memory-summary"

export type MemoryView = {
  /** The organization's «AI müştərini xatırlayır». Off — the rest says nothing and the block is not drawn. */
  enabled: boolean
  summary: { text: string; writtenAt: string | null } | null
  /** How many of the conversation's messages the AI reads, and whether that is all of them. */
  reads: { messages: number; all: boolean }
  /** Which kinds of CRM facts stand in the card the model is given. */
  card: { lead: boolean; deal: boolean; quote: boolean; meeting: boolean; task: boolean; channels: string[] }
  forgottenAt: string | null
  forgottenByName: string | null
}

const NOTHING: Omit<MemoryView, "enabled"> = {
  summary: null,
  reads: { messages: 0, all: true },
  card: { lead: false, deal: false, quote: false, meeting: false, task: false, channels: [] },
  forgottenAt: null,
  forgottenByName: null,
}

/** The view, or null — no such conversation in this organization. */
export async function readMemoryView(input: { organizationId: string; conversationId: string; now?: Date }): Promise<MemoryView | null> {
  const { organizationId, conversationId } = input
  const conversation: { id: string; aiMemory: unknown } | null = await prisma.socialConversation.findFirst({
    where: { id: conversationId, organizationId },
    select: { id: true, aiMemory: true },
  })
  if (!conversation) return null
  if (!(await aiMemoryEnabled(organizationId))) return { enabled: false, ...NOTHING }

  const stored = readStoredMemory(conversation.aiMemory)
  const forgotten = stored.forgetBefore ? new Date(stored.forgetBefore) : null
  const [total, card, forgottenBy]: [number, Awaited<ReturnType<typeof loadCustomerCard>>, { name: string | null } | null] = await Promise.all([
    prisma.channelMessage.count({
      where: { organizationId, conversationId, status: { not: "failed" }, ...(forgotten ? { createdAt: { gt: forgotten } } : {}) },
    }),
    loadCustomerCard({ organizationId, conversationId, now: input.now ?? new Date() }),
    stored.forgottenBy
      ? prisma.user.findFirst({ where: { id: stored.forgottenBy, organizationId }, select: { name: true } })
      : Promise.resolve(null),
  ])
  const all = total <= MEMORY_ROWS
  return {
    enabled: true,
    // The model is given the summary only beside a full window (summaryBlock): the panel says the same.
    summary: stored.text && !all ? { text: stored.text, writtenAt: stored.writtenAt } : null,
    reads: { messages: Math.min(total, MEMORY_ROWS), all },
    card: {
      lead: Boolean(card?.lead),
      deal: Boolean(card?.deal),
      quote: Boolean(card?.quote),
      meeting: Boolean(card?.meeting),
      task: Boolean(card?.task),
      channels: [...new Set((card?.channels ?? []).map((channel) => channel.channel))],
    },
    forgottenAt: stored.forgetBefore,
    forgottenByName: forgottenBy?.name ?? null,
  }
}

/** «Yaddaşı sil»: true when the conversation is this organization's and now forgets. */
export async function forgetConversation(input: { organizationId: string; conversationId: string; userId: string | null; now?: Date }): Promise<boolean> {
  const done = await prisma.socialConversation.updateMany({
    where: { id: input.conversationId, organizationId: input.organizationId },
    data: { aiMemory: forgottenMemory(input.now ?? new Date(), input.userId) as unknown as Prisma.InputJsonValue },
  })
  return done.count > 0
}

/**
 * A deleted contact takes the AI's memory of his conversations with him. The conversations themselves
 * are the inbox's and stay; never throws — the contact is already gone when this runs.
 */
export async function forgetConversationsOfContacts(organizationId: string, contactIds: readonly string[], now: Date = new Date()): Promise<void> {
  if (contactIds.length === 0) return
  try {
    await prisma.socialConversation.updateMany({
      where: { organizationId, contactId: { in: [...contactIds] } },
      data: { aiMemory: forgottenMemory(now, null) as unknown as Prisma.InputJsonValue },
    })
  } catch (error) {
    console.error("[ai-memory] a deleted contact's conversations could not be made to forget:", error instanceof Error ? error.message : error)
  }
}
