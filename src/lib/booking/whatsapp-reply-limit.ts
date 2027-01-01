/**
 * The WhatsApp booking agent's own reply limit: how many times it may answer
 * one client in `REPLY_LIMIT_DAYS`, set by an administrator on «Встречи →
 * WhatsApp» (`bookingWhatsApp.replyLimit`; nothing set = no limit).
 *
 * The owner, 2026-12-01. The module is sold on its own, so its limit is its
 * own: it counts the booking agent's replies only, and lives beside the
 * agent's switch — not in the general AI settings, where a lifetime cap of 50
 * replies per conversation had been stopping the agent in silence.
 *
 * Past the limit the agent leaves the client to people, and tells them: a row
 * in the bell and an e-mail to everyone who works in «Встречи», once a day per
 * conversation. It never goes quiet unannounced.
 */
import { workingAs } from "@/lib/role-ids"
import { bookingDb as prisma } from "./db"
import { createNotification } from "@/lib/notifications"
import { entityTypeHiddenFromUser } from "@/lib/notifications/access"
import { effectiveHiddenModules } from "@/lib/user-module-access"
import { BOOKING_ROLES } from "./access"
import { REPLY_LIMIT_DAYS } from "./whatsapp-setting"
import {
  BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY,
  BOOKING_REPLY_LIMIT_NOTIFICATION_KIND,
  bookingReplyLimitNotificationText,
} from "./whatsapp-reply-limit-notification"

/** The agent's replies to this client in the window: what the limit is compared with. */
export async function bookingAgentReplies(input: { organizationId: string; conversationId: string; now: Date }): Promise<number> {
  return prisma.channelMessage.count({
    where: {
      organizationId: input.organizationId,
      conversationId: input.conversationId,
      direction: "outbound",
      // Every message the agent sends carries this mark (whatsapp-agent.ts); reminders and
      // change notices do not — they are the salon's own messages about a visit, not answers.
      metadata: { path: ["bookingAgent"], equals: true },
      createdAt: { gte: new Date(input.now.getTime() - REPLY_LIMIT_DAYS * 24 * 3600_000) },
    },
  })
}

/**
 * Whether the agent has to leave this client to people. A counter that cannot
 * be read never silences the agent: the general AI limits still guard the spend.
 */
export async function replyLimitReached(input: { organizationId: string; conversationId: string; limit: number | null; now: Date }): Promise<boolean> {
  if (input.limit === null) return false
  try {
    return await bookingAgentReplies(input) >= input.limit
  } catch (error) {
    console.error("[booking reply limit] count failed:", error)
    return false
  }
}

/** Everyone who works in «Встречи»: a booking role, and the module not hidden from them. */
async function bookingPeople(organizationId: string): Promise<{ id: string; preferredLanguage: string | null }[]> {
  const users: { id: string; role: string; hiddenModules: string[]; preferredLanguage: string | null }[] = await prisma.user.findMany({
    where: { organizationId, isActive: true, ...workingAs(...BOOKING_ROLES) },
    orderBy: { id: "asc" },
    select: { id: true, role: true, hiddenModules: true, preferredLanguage: true },
  })
  return users.filter((user) => !entityTypeHiddenFromUser(BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY, effectiveHiddenModules(user.role, user.hiddenModules)))
}

/**
 * Tells the people of «Встречи» that the agent stopped answering this client.
 * One bell row and one e-mail per person per conversation per day (UTC): a
 * client who keeps writing must not ring the whole salon on every message.
 * Never throws — a notice that could not go out must not cost the webhook its 200.
 */
export async function notifyReplyLimitReached(input: {
  organizationId: string
  conversationId: string
  clientName: string
  limit: number
  now: Date
}): Promise<number> {
  let told = 0
  try {
    const day = input.now.toISOString().slice(0, 10)
    // Told already today: the usual case for every further message of a client past the limit.
    // The key below is what makes it exact when two messages arrive at once; this only spares
    // the webhook a round of refused inserts.
    const already = await prisma.notification.findFirst({
      where: {
        organizationId: input.organizationId,
        entityType: BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY,
        entityId: input.conversationId,
        createdAt: { gte: new Date(`${day}T00:00:00.000Z`) },
      },
      select: { id: true },
    })
    if (already) return 0
    for (const person of await bookingPeople(input.organizationId)) {
      const words = bookingReplyLimitNotificationText(person.preferredLanguage, { clientName: input.clientName, limit: input.limit, days: REPLY_LIMIT_DAYS })
      const row = await createNotification({
        organizationId: input.organizationId,
        userId: person.id,
        type: "warning",
        title: words.title,
        message: words.message,
        entityType: BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY,
        entityId: input.conversationId,
        kind: BOOKING_REPLY_LIMIT_NOTIFICATION_KIND,
        push: true,
        email: true,
        idempotencyKey: `booking-reply-limit:${input.conversationId}:${day}`,
      })
      if (row) told += 1
    }
  } catch (error) {
    console.error("[booking reply limit] notice failed:", error)
  }
  return told
}
