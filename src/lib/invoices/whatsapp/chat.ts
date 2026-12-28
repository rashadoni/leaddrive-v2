/**
 * The conversation a reminder went into, for the card of its invoice: what the CRM wrote and what the customer answered.
 * The words are the inbox's, so who may not read that number there sees none of them here.
 */
import { prisma } from "@/lib/prisma"
import { channelVisible, hiddenChannelIdsFor, type ChannelAccessPrincipal } from "@/lib/inbox/channel-access"
import { readerHasModule } from "@/lib/org-module-check"
import { checkPermission, type Role } from "@/lib/permissions"

export type ChatAuth = ChannelAccessPrincipal & { hiddenModules?: string[] }

export async function chatReader(auth: ChatAuth): Promise<(channelConfigId: string | null) => boolean> {
  if (!checkPermission(auth.role as Role, "inbox", "read") || !(await readerHasModule(auth, "omnichannel"))) return () => false
  const hidden = await hiddenChannelIdsFor(auth)
  return (channelConfigId) => channelVisible(hidden, channelConfigId)
}

export interface ReminderChat { conversationId: string; person: string | null; messages: { id: string; own: boolean; text: string; at: string; status: string }[] }

const SHOWN = 6

export async function loadReminderChat(auth: ChatAuth, invoiceId: string): Promise<ReminderChat | null> {
  const orgId = auth.orgId
  const first: { conversationId: string; createdAt: Date } | null = await prisma.invoiceReminder.findFirst({ where: { organizationId: orgId, invoiceId, conversationId: { not: null } }, orderBy: { createdAt: "asc" }, select: { conversationId: true, createdAt: true } })
  if (!first) return null
  const chat: { id: string; channelConfigId: string | null; contactName: string } | null = await prisma.socialConversation.findFirst({ where: { id: first.conversationId, organizationId: orgId }, select: { id: true, channelConfigId: true, contactName: true } })
  if (!chat || !(await chatReader(auth))(chat.channelConfigId)) return null
  const rows: { id: string; direction: string; body: string | null; createdAt: Date; status: string }[] = await prisma.channelMessage.findMany({
    where: { organizationId: orgId, conversationId: chat.id, createdAt: { gte: new Date(first.createdAt.getTime() - 60_000) } }, orderBy: { createdAt: "desc" }, take: SHOWN, select: { id: true, direction: true, body: true, createdAt: true, status: true },
  })
  return { conversationId: chat.id, person: chat.contactName || null, messages: rows.reverse().map((row) => ({ id: row.id, own: row.direction === "outbound", text: (row.body ?? "").slice(0, 600), at: row.createdAt.toISOString(), status: row.status })) }
}
