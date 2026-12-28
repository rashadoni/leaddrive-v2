import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { logAudit, prisma } from "@/lib/prisma"
import { financeTelegramText } from "@/lib/finance/notice-letter"
import { changeFinanceNotifSettings } from "@/lib/finance/notification-store"
import { telegramOfFinance } from "@/lib/finance/settings-screen"
import { sendFinanceTelegram } from "@/lib/finance/telegram-send"
import { loadFinanceTelegramTarget } from "@/lib/finance/telegram-target"
import { financeChatConnectedLetter } from "@/lib/notifications/crm-notice-text"
import { staffGroups } from "@/lib/telegram-staff/groups"
import { organizationLocale } from "@/lib/ticketing/customer-locale"

/**
 * The group finance notices go to (docs/mockups/finance-settings, «Bildirişlər»). GET — the groups the company's bot was
 * added to, asked again while the person is adding it; POST { group } — notices go to this one, said in the group itself;
 * DELETE — nowhere.
 */
export const GET = withRlsAuth("finance", "read", async (_req, { orgId }) => {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  return NextResponse.json({ data: await telegramOfFinance(orgId, org?.settings) })
})

const audit = (orgId: string, userId: string | null | undefined, before: boolean, after: boolean) =>
  logAudit(orgId, "finance_notification_telegram_updated", "organization", orgId, "Finance notification settings", {
    userId: userId ?? undefined, oldValue: { telegramConnected: before }, newValue: { telegramConnected: after, chatChanged: true },
  })

export const POST = withRlsAuth("finance", "write", async (req, { orgId, userId }) => {
  const parsed = z.object({ group: z.string().min(1).max(100) }).strict().safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Which group?", code: "GROUP_UNKNOWN" }, { status: 400 })
  const group = (await staffGroups(orgId)).find((one) => one.id === parsed.data.group)
  if (!group) return NextResponse.json({ error: "The bot is not in this group", code: "GROUP_UNKNOWN" }, { status: 404 })

  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  // The group hears it first: a group the bot may not write to is not taken.
  const target = await loadFinanceTelegramTarget(orgId, { telegramVia: "company", telegramChatId: group.chatId } as Parameters<typeof loadFinanceTelegramTarget>[1])
  const said = target ? await sendFinanceTelegram(target, financeTelegramText(financeChatConnectedLetter()(organizationLocale(org?.settings)), "✅")) : { ok: false as const, reason: "rejected" as const, detail: "" }
  if (!said.ok) return NextResponse.json({ error: "Telegram did not accept the message", code: said.reason === "rejected" ? "TELEGRAM_REJECTED" : "TELEGRAM_UNREACHABLE" }, { status: 502 })

  const { before, after } = await changeFinanceNotifSettings(orgId, (saved) => ({ ...saved, telegramVia: "company", telegramChatId: group.chatId, telegramBotToken: "" }))
  if (before.telegramChatId !== after.telegramChatId) await audit(orgId, userId, before.telegramChatId !== "", true)
  return NextResponse.json({ data: await telegramOfFinance(orgId, { ...((org?.settings ?? {}) as object), financeNotifications: after }) })
})

export const DELETE = withRlsAuth("finance", "write", async (_req, { orgId, userId }) => {
  const { before } = await changeFinanceNotifSettings(orgId, (saved) => ({ ...saved, telegramVia: "", telegramChatId: "", telegramBotToken: "" }))
  if (before.telegramChatId) await audit(orgId, userId, true, false)
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  return NextResponse.json({ data: await telegramOfFinance(orgId, org?.settings) })
})
