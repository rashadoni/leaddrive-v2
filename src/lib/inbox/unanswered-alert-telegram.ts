/**
 * «Клиент без ответа N минут» in the employees' Telegram bot: the notice as a card with «Götür» —
 * «I take this conversation» (owner 2026-12-22, mock-up docs/mockups/ai-agent-sales-gaps — «Давай»).
 *
 * The card replaces the bell's plain copy for a notice about ONE customer (telegram-staff/notify.ts);
 * a notice about several stays a line with a link. Its words are the notice's own, in the reader's
 * language; the buttons are the bot's — Azerbaijani, like everything it says.
 *
 * «Götür» assigns the conversation to the person who pressed. Who may press is checked at the press,
 * not when the card went out: a working employee with Omni-Channel open, the right to answer in the
 * inbox, and this very page not hidden from them — the same things the CRM asks before it lets them
 * answer. A conversation that is closed or in the trash is not taken. Taking is not answering: the
 * clock of the alert stops only when somebody writes to the customer.
 *
 * One card = one TelegramStaffAction row (kind "inbox_unanswered"): pending → running → done, or
 * answered when a colleague took the conversation first.
 */
import { prisma, logAudit } from "@/lib/prisma"
import { checkPermission } from "@/lib/permissions"
import { APP_URL } from "@/lib/domains"
import { editMessageText, sendMessage, type InlineButton } from "@/lib/telegram-staff/bot-api"
import { decryptBotToken } from "@/lib/telegram-staff/bot-config"
import { loadStaffActor } from "@/lib/telegram-staff/actor"
import { inboxUnansweredNotificationUrl } from "@/lib/inbox/unanswered-alert-notification"

export const UNANSWERED_CARD_KIND = "inbox_unanswered"
/** A card older than a day offers nothing: the customer was answered or the list has moved on. */
const CARD_TTL_MS = 24 * 3600_000

/** The bot speaks Azerbaijani (owner 2026-10-25). */
const T = {
  take: "Götür", open: "CRM-də aç",
  taken: "✅ Yazışmanı götürdünüz.", takenToast: "Götürdünüz",
  takenBy: (name: string) => `${name || "Həmkarınız"} götürdü.`,
  yours: "Bu yazışma artıq sizdədir.",
  closed: "Bu yazışma artıq bağlanıb.",
  gone: "Bu artıq aktual deyil.",
  notYours: "Bu sizin kartınız deyil.",
  notAllowed: "Bu yazışmanı götürmək hüququnuz yoxdur.",
  failed: "Alınmadı, CRM-də yoxlayın.",
}

interface LinkRow { id: string; organizationId: string; userId: string; chatId: string; linkedAt: Date }
interface CardPayload { conversationId: string; chatId: string; text: string; messageId?: number }

function readPayload(value: unknown): CardPayload | null {
  const p = (value && typeof value === "object" ? value : {}) as Record<string, unknown>
  return typeof p.conversationId === "string" && typeof p.chatId === "string" && typeof p.text === "string" ? (p as unknown as CardPayload) : null
}

const urlOf = (conversationId: string) => `${APP_URL.replace(/\/$/, "")}${inboxUnansweredNotificationUrl(conversationId)}`
const openButton = (conversationId: string): InlineButton[][] => [[{ text: T.open, url: urlOf(conversationId) }]]
const buttons = (actionId: string, conversationId: string): InlineButton[][] => [
  [{ text: T.take, callback_data: `u:${actionId}:t` }],
  ...openButton(conversationId),
]

/**
 * The card for one person, in place of the bell's plain copy. True when it went; false — no bot or
 * not linked. Called inside the tenant scope (telegram-staff/notify.ts).
 */
export async function sendUnansweredCard(
  notice: { organizationId: string; userId: string; conversationId: string; title: string; message: string },
  now: Date = new Date(),
): Promise<boolean> {
  const orgId = notice.organizationId
  const link = await prisma.telegramStaffLink.findFirst({
    where: { organizationId: orgId, userId: notice.userId, bot: { isActive: true } },
    select: { id: true, chatId: true, bot: { select: { tokenCiphertext: true } } },
  })
  if (!link) return false
  const text = [notice.title, notice.message].filter((part) => part?.trim()).join("\n")
  const payload: CardPayload = { conversationId: notice.conversationId, chatId: link.chatId, text }
  const row = await prisma.telegramStaffAction.create({
    data: { organizationId: orgId, linkId: link.id, kind: UNANSWERED_CARD_KIND, payload: payload as object, expiresAt: new Date(now.getTime() + CARD_TTL_MS) },
    select: { id: true },
  })
  try {
    const message = await sendMessage(decryptBotToken(orgId, link.bot.tokenCiphertext), link.chatId, text, buttons(row.id, notice.conversationId))
    await prisma.telegramStaffAction.update({ where: { id: row.id }, data: { payload: { ...payload, messageId: message.message_id } as object } })
    return true
  } catch (error) {
    await prisma.telegramStaffAction.update({ where: { id: row.id }, data: { status: "failed", error: (error instanceof Error ? error.message : "send failed").slice(0, 300) } })
    return false
  }
}

export interface UnansweredPress {
  toast?: string
  card?: { text: string; buttons?: InlineButton[][] }
}

/** The colleagues' cards about the same conversation stop offering «Götür» and say who took it. Never throws. */
async function settleOtherCards(orgId: string, conversationId: string, exceptId: string, words: string, now: Date): Promise<void> {
  try {
    const open = await prisma.telegramStaffAction.findMany({
      where: { organizationId: orgId, kind: UNANSWERED_CARD_KIND, status: "pending", id: { not: exceptId }, payload: { path: ["conversationId"], equals: conversationId } },
      select: { id: true, payload: true, link: { select: { bot: { select: { tokenCiphertext: true } } } } },
    })
    for (const row of open) {
      const claimed = await prisma.telegramStaffAction.updateMany({ where: { id: row.id, status: "pending" }, data: { status: "answered", decidedAt: now } })
      const payload = readPayload(row.payload)
      if (claimed.count !== 1 || !payload?.messageId) continue
      await editMessageText(decryptBotToken(orgId, row.link.bot.tokenCiphertext), payload.chatId, payload.messageId, `${payload.text}\n\n— ${words}`, openButton(conversationId)).catch(() => undefined)
    }
  } catch (error) {
    console.error("[unanswered-alert] cards not settled:", error instanceof Error ? error.name : typeof error)
  }
}

/** A press on «Götür», inside the bot's tenant scope. */
export async function pressUnansweredCard(input: { link: LinkRow; actionId: string; now: Date }): Promise<UnansweredPress> {
  const { link, now } = input
  const orgId = link.organizationId
  const card = await prisma.telegramStaffAction.findFirst({
    where: { id: input.actionId, organizationId: orgId, kind: UNANSWERED_CARD_KIND },
    select: { id: true, linkId: true, status: true, expiresAt: true, payload: true },
  })
  const payload = card ? readPayload(card.payload) : null
  if (!card || !payload) return { toast: T.gone }
  if (card.linkId !== link.id) return { toast: T.notYours }
  if (card.status !== "pending" || card.expiresAt <= now) return { toast: T.gone }
  const claimed = await prisma.telegramStaffAction.updateMany({ where: { id: card.id, status: "pending" }, data: { status: "running", decidedAt: now } })
  if (claimed.count !== 1) return { toast: T.gone }

  const conversationId = payload.conversationId
  const finish = async (status: "pending" | "done" | "answered", press: UnansweredPress): Promise<UnansweredPress> => {
    await prisma.telegramStaffAction.update({ where: { id: card.id }, data: { status, decidedAt: status === "pending" ? null : now, ...(status === "done" ? { resultId: conversationId } : {}) } })
    return press
  }
  const closing = (words: string): Promise<UnansweredPress> =>
    finish("answered", { toast: words, card: { text: `${payload.text}\n\n— ${words}`, buttons: openButton(conversationId) } })

  try {
    const loaded = await loadStaffActor(link, "omnichannel")
    if (!loaded.ok || !checkPermission(loaded.actor.role, "inbox", "write")) return finish("pending", { toast: T.notAllowed })
    const actor = loaded.actor
    const [person, conversation] = await Promise.all([
      prisma.user.findFirst({ where: { id: actor.userId, organizationId: orgId }, select: { hiddenChannelConfigIds: true } }),
      prisma.socialConversation.findFirst({
        where: { id: conversationId, organizationId: orgId },
        select: { id: true, status: true, deletedAt: true, assignedTo: true, channelConfigId: true, contactName: true },
      }),
    ])
    if (!conversation || conversation.deletedAt) return closing(T.gone)
    if (conversation.status !== "open") return closing(T.closed)
    const hidden: string[] = actor.role === "admin" || actor.role === "superadmin" ? [] : person?.hiddenChannelConfigIds ?? []
    if (conversation.channelConfigId && hidden.includes(conversation.channelConfigId)) return finish("pending", { toast: T.notAllowed })
    if (conversation.assignedTo === actor.userId) {
      return finish("done", { toast: T.yours, card: { text: `${payload.text}\n\n${T.yours}`, buttons: openButton(conversationId) } })
    }
    // Compare-and-set on the owner that was read: two people pressing at once — one takes it.
    const taken = await prisma.socialConversation.updateMany({
      where: { id: conversationId, organizationId: orgId, status: "open", deletedAt: null, assignedTo: conversation.assignedTo },
      data: { assignedTo: actor.userId },
    })
    if (taken.count !== 1) return finish("pending", { toast: T.failed })
    await logAudit(orgId, "update", "conversation", conversationId, conversation.contactName || "conversation", {
      userId: actor.userId, oldValue: { assignedTo: conversation.assignedTo }, newValue: { assignedTo: actor.userId, via: "telegram" },
    }).catch(() => undefined)
    await settleOtherCards(orgId, conversationId, card.id, T.takenBy(actor.name), now)
    return finish("done", { toast: T.takenToast, card: { text: `${payload.text}\n\n${T.taken}`, buttons: openButton(conversationId) } })
  } catch (error) {
    console.error("[unanswered-alert] telegram press failed:", error instanceof Error ? error.name : typeof error)
    return finish("pending", { toast: T.failed })
  }
}
