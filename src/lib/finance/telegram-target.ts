/**
 * Where an organization's finance notices go in Telegram: the group of the company's own bot it chose, or the bot and the
 * chat it typed by hand before 2026-12-28. Null — nowhere, and nothing is sent.
 */
import { prisma } from "@/lib/prisma"
import { ensureTenantDataKeys } from "@/lib/crypto/tenant-data-keys"
import { financeTelegramTarget, isTelegramChatId, type FinanceNotifSettings, type FinanceTelegramTarget } from "@/lib/finance/notification-settings"
import { decryptBotToken } from "@/lib/telegram-staff/bot-config"

export async function loadFinanceTelegramTarget(orgId: string, settings: FinanceNotifSettings): Promise<FinanceTelegramTarget | null> {
  if (settings.telegramVia !== "company") return financeTelegramTarget(settings)
  if (!isTelegramChatId(settings.telegramChatId)) return null
  try {
    // The bot was taken out of the group, or another bot is connected now: the group is no longer ours to write to.
    const group = (await prisma.telegramStaffGroup.findFirst({
      where: { organizationId: orgId, chatId: settings.telegramChatId, leftAt: null, bot: { isActive: true } },
      select: { bot: { select: { tokenCiphertext: true } } },
    })) as { bot: { tokenCiphertext: string } } | null
    if (!group) return null
    // The scheduled notices run outside a request, where nobody has loaded the organization's key yet.
    await ensureTenantDataKeys(orgId)
    return { botToken: decryptBotToken(orgId, group.bot.tokenCiphertext), chatId: settings.telegramChatId }
  } catch (error) {
    console.error("[Finance TG] the company's bot could not be read", error instanceof Error ? error.name : typeof error)
    return null
  }
}
