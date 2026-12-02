import { prisma } from "@/lib/prisma"
import { PAGE_SIZE } from "@/lib/constants"
import { visibleChannelWhere } from "@/lib/inbox/channel-access"
import { isContactLinkablePlatform } from "@/lib/inbox/contact-link"

/**
 * The number on «Gələn qutusu» in the menu: conversations with a customer message nobody has read,
 * that this person should answer — theirs, ones they take part in, and unassigned ones (owner
 * 2026-12-02: «Непрочитанные переписки»). A conversation assigned to someone else is that person's
 * number, not this one's.
 *
 * Until that day the badge counted this person's unread inbox notifications, and the webhooks notify
 * only the assignee and participants — so a message in an unassigned conversation, most of them, lit
 * the row in the list and nothing in the menu.
 *
 * It counts what the list shows, so the number can be cleared by opening what it counts:
 * - the same window — the newest PAGE_SIZE.INBOX messages on channels visible to this person
 *   (GET /api/v1/inbox builds its threads from exactly those); an unread message older than that
 *   is in no row of the list;
 * - the same «unread» — an inbound message whose status is not `read`, which opening the
 *   conversation sets (PATCH /api/v1/inbox);
 * - one customer, one conversation — the list merges a customer's channels into one thread, so
 *   messages count by the customer when the conversation or message names one.
 * A conversation in the trash, closed, or snoozed into the future is not waiting for an answer and
 * is left out. A message without a stored conversation (e-mail, SMS) has nobody assigned and counts.
 */
type UnreadMessage = { conversationId: string | null; contactId: string | null; from: string }
type WaitingConversation = {
  id: string
  platform: string
  contactId: string | null
  assignedTo: string | null
  deletedAt: Date | null
  status: string
  snoozedUntil: Date | null
  participants: Array<{ userId: string }>
}

export async function countUnreadConversations(opts: {
  organizationId: string
  userId: string
  hiddenChannels: ReadonlySet<string>
  now?: Date
  window?: number
}): Promise<number> {
  const { organizationId, userId } = opts
  const now = opts.now ?? new Date()
  const window = opts.window ?? PAGE_SIZE.INBOX
  const visible = visibleChannelWhere(opts.hiddenChannels)
  const base = { organizationId, ...(visible ? { AND: [visible] } : {}) }

  // The oldest message the list still reads. Fewer messages than the window — the list reads them all.
  const edge: { createdAt: Date } | null = await prisma.channelMessage.findFirst({
    where: base,
    orderBy: { createdAt: "desc" },
    skip: window - 1,
    select: { createdAt: true },
  })

  const unread: UnreadMessage[] = await prisma.channelMessage.findMany({
    where: {
      ...base,
      direction: "inbound",
      status: { not: "read" },
      historyImportedAt: null,
      ...(edge ? { createdAt: { gte: edge.createdAt } } : {}),
    },
    select: { conversationId: true, contactId: true, from: true },
    take: window,
  })
  if (unread.length === 0) return 0

  const conversationIds = [...new Set(unread.map((m) => m.conversationId).filter((id): id is string => Boolean(id)))]
  const conversations: WaitingConversation[] = conversationIds.length
    ? await prisma.socialConversation.findMany({
        where: { id: { in: conversationIds }, organizationId },
        select: {
          id: true,
          platform: true,
          contactId: true,
          assignedTo: true,
          deletedAt: true,
          status: true,
          snoozedUntil: true,
          participants: { where: { userId }, select: { userId: true } },
        },
      })
    : []
  const byId = new Map(conversations.map((c) => [c.id, c]))

  const waiting = new Set<string>()
  for (const message of unread) {
    const conversation = message.conversationId ? byId.get(message.conversationId) : undefined
    if (conversation) {
      if (conversation.deletedAt) continue
      if (conversation.status === "resolved" || conversation.status === "archived") continue
      if (conversation.snoozedUntil && conversation.snoozedUntil > now) continue
      const mine = conversation.assignedTo === userId || conversation.participants.length > 0
      if (conversation.assignedTo && !mine) continue
      // Instagram and Messenger carry no customer of their own: the conversation says whose it is.
      const contactId = isContactLinkablePlatform(conversation.platform) ? conversation.contactId : message.contactId
      waiting.add(contactId ? `contact:${contactId}` : `conversation:${conversation.id}`)
      continue
    }
    if (message.conversationId) continue // a conversation of another organisation, or gone
    waiting.add(message.contactId ? `contact:${message.contactId}` : `address:${message.from}`)
  }
  return waiting.size
}
