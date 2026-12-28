/**
 * The groups the company's bot sits in (owner 2026-12-28, docs/mockups/finance-settings): «Botu maliyyə qrupunuza əlavə
 * edin, CRM qrupu özü tapır». Telegram tells the bot that it was added — as `my_chat_member`, and to a bot connected before
 * that was asked for, as an ordinary service message of the group — and the name of the group is what a person chooses by.
 *
 * Nothing written in a group is read, kept or answered.
 */
import { prisma } from "@/lib/prisma"
import { decryptBotToken } from "./bot-config"
import type { StaffBotRow, TelegramUpdate } from "./handle-update"

export interface StaffGroup { id: string; title: string; addedBy: string | null }

const TITLE_MAX = 200
/** The number before the colon of a bot's token is its own id. */
const ownId = (bot: StaffBotRow) => Number(decryptBotToken(bot.organizationId, bot.tokenCiphertext).split(":")[0])

/** True when the update is about a group: there is nothing else to do with it. */
export async function noteStaffGroup(bot: StaffBotRow, update: TelegramUpdate, now: Date): Promise<boolean> {
  const event = update.my_chat_member ?? update.message
  if (!event || (event.chat.type !== "group" && event.chat.type !== "supergroup")) return false
  const chatId = String(event.chat.id)
  const where = { organizationId: bot.organizationId, botId: bot.id, chatId }

  const movedTo = update.message?.migrate_to_chat_id
  if (movedTo) {
    await moveGroup(bot, chatId, String(movedTo))
    return true
  }
  const out = update.my_chat_member ? ["left", "kicked"].includes(update.my_chat_member.new_chat_member?.status ?? "") : !!update.message?.left_chat_member && update.message.left_chat_member.id === ownId(bot)
  if (out) {
    await prisma.telegramStaffGroup.updateMany({ where, data: { leftAt: now } })
    return true
  }
  const title = (event.chat.title ?? "").trim().slice(0, TITLE_MAX) || chatId
  const known = await prisma.telegramStaffGroup.updateMany({ where, data: { title, leftAt: null } })
  if (known.count === 0) {
    const from = event.from
    await prisma.telegramStaffGroup.createMany({
      data: [{ ...where, title, addedBy: from?.username ? `@${from.username}` : from?.first_name?.trim().slice(0, 100) || null }],
      skipDuplicates: true,
    })
  }
  return true
}

/** A group grown into a supergroup gets another number: what was sent to the old one goes to the new. */
async function moveGroup(bot: StaffBotRow, from: string, to: string): Promise<void> {
  const orgId = bot.organizationId
  await prisma.$transaction(async (tx: typeof prisma) => {
    const old = await tx.telegramStaffGroup.findFirst({ where: { organizationId: orgId, botId: bot.id, chatId: from } })
    if (!old) return
    await tx.telegramStaffGroup.deleteMany({ where: { organizationId: orgId, botId: bot.id, chatId: to } })
    await tx.telegramStaffGroup.update({ where: { id: old.id }, data: { chatId: to, leftAt: null } })
    await tx.$executeRawUnsafe(
      `UPDATE organizations SET settings = jsonb_set(settings::jsonb, '{financeNotifications,telegramChatId}', to_jsonb($2::text))
       WHERE id = $1 AND settings::jsonb #>> '{financeNotifications,telegramChatId}' = $3`,
      orgId, to, from,
    )
  })
}

/** The groups the bot is in now, the last one it was added to first. */
export async function staffGroups(orgId: string): Promise<(StaffGroup & { chatId: string })[]> {
  return prisma.telegramStaffGroup.findMany({
    where: { organizationId: orgId, leftAt: null, bot: { isActive: true } },
    select: { id: true, chatId: true, title: true, addedBy: true },
    orderBy: { createdAt: "desc" }, take: 20,
  })
}
