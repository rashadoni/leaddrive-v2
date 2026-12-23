/**
 * Reads what the inbox AI remembers of a conversation (rules — lib/inbox/ai-memory) and what the CRM
 * knows about the person (lib/inbox/ai-memory-card).
 *
 * Both live reply paths call this and nothing else: the reply engine of the social channels
 * (lib/social/ai-autoreply `generateChannelAiReply`) and the WhatsApp assistant
 * (api/v1/webhooks/whatsapp `handleAiAutoReply`). A new path that writes to a customer as the inbox AI
 * reads the conversation here too, or its AI will not know what a colleague wrote an hour earlier.
 *
 * Every read names the organization: the conversation id alone is never the key. The card is a
 * courtesy to the reply, never its condition: whatever fails to read is simply not on it.
 */
import { prisma } from "@/lib/prisma"
import { screenInboundCustomerTexts } from "@/lib/ai/inbound-screen"
import { shownStage } from "@/lib/ai/stage-labels"
import { dealStageRule, openDealWhere, openTaskWhere } from "@/lib/crm-metrics"
import { messageForModel } from "@/lib/inbox/message-for-model"
import {
  MEMORY_ROWS,
  readAiMemorySetting,
  rememberConversation,
  speakerOf,
  type ConversationMemory,
  type MemoryRow,
} from "@/lib/inbox/ai-memory"
import { CARD_CHANNELS_MAX, QUOTE_STATES, crmCardBlock, type CrmCard, type QuoteState } from "@/lib/inbox/ai-memory-card"
import { readStoredMemory, summaryBlock } from "@/lib/inbox/ai-memory-summary"

/**
 * The conversation for the model, and what goes into the customer context beside it ("" — nothing to
 * say): the summary of what is older than the messages read, and the CRM card.
 */
export type RememberedConversation = ConversationMemory & { summary: string; card: string }

const DEFAULT_ZONE = "Asia/Baku"
type Language = "az" | "ru" | "en"

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

async function memorySettings(organizationId: string): Promise<{ enabled: boolean; timeZone: string; language: Language }> {
  const organization: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } })
  const settings = record(organization?.settings)
  const zone = typeof settings.timezone === "string" && settings.timezone ? settings.timezone : DEFAULT_ZONE
  const language = settings.language === "az" || settings.language === "en" ? settings.language : "ru"
  return { enabled: readAiMemorySetting(settings).enabled, timeZone: zone, language }
}

/** Whether this organization's AI remembers customers. Any failed read is «no»: the reply goes as it always did. */
export async function aiMemoryEnabled(organizationId: string): Promise<boolean> {
  try {
    return (await memorySettings(organizationId)).enabled
  } catch {
    return false
  }
}

type DealRow = { id: string; stage: string; pipelineId: string | null; expectedClose: Date | null; assignedTo: string | null }
type OtherConversation = { id: string; platform: string; metadata: unknown; lastMessageAt: Date }

/**
 * What the CRM knows about the person of this conversation, or null — nothing, or it could not be
 * read. Only what lib/inbox/ai-memory-card prints is read at all: no note, no amount, no task text.
 */
export async function loadCustomerCard(input: {
  organizationId: string
  conversationId: string
  now: Date
  language?: Language
}): Promise<CrmCard | null> {
  const { organizationId, conversationId, now } = input
  try {
    const conversation: { id: string; contactId: string | null; metadata: unknown } | null = await prisma.socialConversation.findFirst({
      where: { id: conversationId, organizationId },
      select: { id: true, contactId: true, metadata: true },
    })
    if (!conversation) return null
    const contactId = conversation.contactId

    // The lead this conversation produced: the AI's own qualification, or the one a person made from it.
    const qualified = record(conversation.metadata).qualificationLeadId
    const tagged: { leadId: string | null } | null = typeof qualified === "string" && qualified ? null : await prisma.channelMessage.findFirst({
      where: { organizationId, conversationId, leadId: { not: null } },
      orderBy: { createdAt: "desc" },
      select: { leadId: true },
    })
    const leadId = typeof qualified === "string" && qualified ? qualified : tagged?.leadId ?? null

    const rule = contactId ? await dealStageRule(organizationId) : null
    const [lead, deals, others]: [
      { status: string; assignedTo: string | null } | null,
      DealRow[],
      OtherConversation[],
    ] = await Promise.all([
      leadId
        ? prisma.lead.findFirst({ where: { id: leadId, organizationId }, select: { status: true, assignedTo: true } })
        : Promise.resolve(null),
      contactId && rule
        ? prisma.deal.findMany({
            where: { organizationId, contactId, ...openDealWhere(rule) },
            orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
            take: 6,
            select: { id: true, stage: true, pipelineId: true, expectedClose: true, assignedTo: true },
          })
        : Promise.resolve([]),
      contactId
        ? prisma.socialConversation.findMany({
            where: { organizationId, contactId, deletedAt: null, id: { not: conversationId } },
            orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
            take: CARD_CHANNELS_MAX,
            select: { id: true, platform: true, metadata: true, lastMessageAt: true },
          })
        : Promise.resolve([]),
    ])
    const deal = deals[0] ?? null
    const dealIds = deals.map((row) => row.id)
    const whose = [
      ...(contactId ? [{ contactId }] : []),
      ...(leadId ? [{ leadId }] : []),
    ]
    const about = [
      ...(contactId ? [{ relatedType: "contact", relatedId: contactId }] : []),
      ...(leadId ? [{ relatedType: "lead", relatedId: leadId }] : []),
      ...(dealIds.length ? [{ relatedType: "deal", relatedId: { in: dealIds } }] : []),
    ]

    const [stage, quote, meeting, task, owners, lastSaid]: [
      { displayName: string } | null,
      { quoteNumber: string; status: string; sentAt: Date | null; createdAt: Date } | null,
      { startsAt: Date; bookingPage: { title: string } | null } | null,
      { dueDate: Date | null } | null,
      Array<{ id: string; name: string | null }>,
      Array<MemoryRow | null>,
    ] = await Promise.all([
      deal
        ? prisma.pipelineStage.findFirst({
            where: { organizationId, name: deal.stage, ...(deal.pipelineId ? { pipelineId: deal.pipelineId } : {}) },
            select: { displayName: true },
          })
        : Promise.resolve(null),
      contactId || dealIds.length
        ? prisma.quote.findFirst({
            where: {
              organizationId,
              status: { in: [...QUOTE_STATES] },
              OR: [...(contactId ? [{ contactId }] : []), ...(dealIds.length ? [{ dealId: { in: dealIds } }] : [])],
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: { quoteNumber: true, status: true, sentAt: true, createdAt: true },
          })
        : Promise.resolve(null),
      whose.length
        ? prisma.booking.findFirst({
            where: { organizationId, status: "confirmed", cancelledAt: null, startsAt: { gte: now }, OR: whose },
            orderBy: [{ startsAt: "asc" }, { id: "asc" }],
            select: { startsAt: true, bookingPage: { select: { title: true } } },
          })
        : Promise.resolve(null),
      about.length
        ? prisma.task.findFirst({
            where: { organizationId, deletedAt: null, ...openTaskWhere(), dueDate: { gte: now }, OR: about },
            orderBy: [{ dueDate: "asc" }, { id: "asc" }],
            select: { dueDate: true },
          })
        : Promise.resolve(null),
      prisma.user.findMany({
        where: { organizationId, id: { in: [lead?.assignedTo, deal?.assignedTo].filter((id): id is string => Boolean(id)) } },
        select: { id: true, name: true },
      }),
      Promise.all(others.map((other) => prisma.channelMessage.findFirst({
        where: { organizationId, conversationId: other.id, status: { not: "failed" } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { direction: true, body: true, status: true, metadata: true, createdAt: true },
      }))),
    ])
    const ownerName = (id: string | null | undefined) => (id ? owners.find((user) => user.id === id)?.name ?? null : null)

    const channels: CrmCard["channels"] = others.map((other, index) => {
      const last = lastSaid[index]
      const speaker = last ? speakerOf(last) : null
      const from: "customer" | "company" = speaker === "customer" ? "customer" : "company"
      const text = last && speaker ? String(last.body ?? "").trim() : ""
      // A customer's words from another channel pass the same screen as this one's.
      const said = text && (from === "company" || screenInboundCustomerTexts([text]).allowed) ? text : null
      const meta = record(other.metadata)
      const channel = other.platform === "inbox" && typeof meta.channel === "string" && meta.channel ? meta.channel : other.platform
      return { channel, at: last?.createdAt ?? other.lastMessageAt, from, said }
    })

    const card: CrmCard = {
      lead: lead ? { status: lead.status, owner: ownerName(lead.assignedTo) } : null,
      deal: deal
        ? {
            stage: shownStage(deal.stage, stage?.displayName, input.language ?? "ru"),
            expectedClose: deal.expectedClose,
            owner: ownerName(deal.assignedTo),
            more: Math.max(0, deals.length - 1),
          }
        : null,
      quote: quote ? { number: quote.quoteNumber, at: quote.sentAt ?? quote.createdAt, state: quote.status as QuoteState } : null,
      meeting: meeting ? { at: meeting.startsAt, title: meeting.bookingPage?.title ?? "" } : null,
      task: task?.dueDate ? { due: task.dueDate } : null,
      channels,
    }
    const empty = !card.lead && !card.deal && !card.quote && !card.meeting && !card.task && card.channels.length === 0
    return empty ? null : card
  } catch (error) {
    console.error("[ai-memory] the customer's card could not be read:", error instanceof Error ? error.message : error)
    return null
  }
}

/**
 * The conversation for the reply to `current`, or null — the switch is off, the conversation has no
 * stored message yet, or it could not be read. Null means «answer as before», never «answer nothing».
 *
 * Nothing written before «Yaddaşı sil» was pressed is read: not as a message, not as the summary.
 */
export async function loadConversationMemory(input: {
  organizationId: string
  conversationId: string | null | undefined
  /** The customer message being answered. */
  current: string
  now?: Date
}): Promise<RememberedConversation | null> {
  const { organizationId, conversationId } = input
  if (!conversationId) return null
  let settings: Awaited<ReturnType<typeof memorySettings>>
  try {
    settings = await memorySettings(organizationId)
  } catch {
    return null
  }
  if (!settings.enabled) return null
  try {
    const kept: { aiMemory: unknown } | null = await prisma.socialConversation.findFirst({
      where: { id: conversationId, organizationId },
      select: { aiMemory: true },
    })
    const stored = readStoredMemory(kept?.aiMemory)
    const forgotten = stored.forgetBefore ? new Date(stored.forgetBefore) : null
    const rows: MemoryRow[] = await prisma.channelMessage.findMany({
      where: { organizationId, conversationId, ...(forgotten ? { createdAt: { gt: forgotten } } : {}) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: MEMORY_ROWS,
      select: { direction: true, body: true, status: true, metadata: true, createdAt: true },
    })
    // Without «Yaddaşı sil» an empty conversation is one this path does not know: answer as before.
    // After it, «nothing to read» is the answer — the old session's history must not come back.
    if (rows.length === 0 && !forgotten) return null
    const memory = rememberConversation([...rows].reverse(), input.current, {
      render: (row) => messageForModel(row.body ?? "", row.metadata),
      withheld: (text) => !screenInboundCustomerTexts([text]).allowed,
    })
    const now = input.now ?? new Date()
    const card = await loadCustomerCard({ organizationId, conversationId, now, language: settings.language })
    // The summary was written from customers' words: it passes the same screen before the model reads it.
    const summary = stored.text && screenInboundCustomerTexts([stored.text]).allowed
      ? summaryBlock(stored, { timeZone: settings.timeZone, windowRows: rows.length })
      : ""
    return { ...memory, summary, card: crmCardBlock(card, { now, timeZone: settings.timeZone }) }
  } catch (error) {
    console.error("[ai-memory] the conversation could not be read:", error instanceof Error ? error.message : error)
    return null
  }
}
