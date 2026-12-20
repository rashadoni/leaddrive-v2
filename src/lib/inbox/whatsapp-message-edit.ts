/**
 * The customer changed or deleted a message they had already sent.
 *
 * WhatsApp reports both, and only for a number that kept the WhatsApp Business app (Coexistence):
 * `messages[0].type = "edit"` with `edit.original_message_id` within 15 minutes of the message, and
 * `type = "revoke"` with `revoke.original_message_id` within two days. Instagram and Messenger have
 * had the unsend half since lib/social/meta-dm-inbound-content; this is the WhatsApp side of it,
 * plus the edit, which no other channel reports.
 *
 * The row keeps the NEW words — what the customer sees in their app is what the operator must
 * answer — and says that they were changed, with the first version it had. Without that, an
 * operator who already read «10 qutu» would answer a message that now says «1 qutu» and never know.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/**
 * Apply an edit to the stored inbound message. `false` when that message is not ours to change —
 * an unknown id, another organization's row, or a message this number never received.
 */
export async function applyWhatsAppMessageEdit(input: {
  organizationId: string
  channelConfigId: string
  /** `edit.original_message_id` — the wamid of the message that was edited. */
  originalMessageId: string
  /** What it says now. */
  body: string
  at?: Date
}): Promise<boolean> {
  const { organizationId, channelConfigId, originalMessageId, body } = input
  if (!originalMessageId.trim() || !body.trim()) return false
  const row = await prisma.channelMessage.findFirst({
    where: {
      organizationId,
      channelConfigId,
      channelType: "whatsapp",
      direction: "inbound",
      externalId: originalMessageId,
    },
    select: { id: true, body: true, metadata: true, conversationId: true, createdAt: true },
  })
  if (!row) return false
  const metadata = record(row.metadata)
  // Edited twice: `editedWas` stays the version the operator may already have acted on, and
  // `editedAt` moves to the latest change.
  const was = typeof metadata.editedWas === "string" ? metadata.editedWas : row.body
  await prisma.channelMessage.update({
    where: { id: row.id },
    data: {
      body,
      metadata: {
        ...metadata,
        editedAt: (input.at ?? new Date()).toISOString(),
        editedWas: was,
      } as Prisma.InputJsonValue,
    },
  })
  // The list shows the last message of a conversation; after an edit of that message it would
  // otherwise keep the old words.
  if (row.conversationId) {
    const newer = await prisma.channelMessage.findFirst({
      where: { organizationId, conversationId: row.conversationId, createdAt: { gt: row.createdAt } },
      select: { id: true },
    })
    if (!newer) {
      await prisma.socialConversation.updateMany({
        where: { id: row.conversationId, organizationId },
        data: { lastMessage: body },
      })
    }
  }
  return true
}
