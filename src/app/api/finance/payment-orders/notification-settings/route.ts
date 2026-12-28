import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { logAudit, prisma } from "@/lib/prisma"
import {
  TELEGRAM_BOT_TOKEN_MASK,
  exposeFinanceNotifSettings,
  isTelegramBotToken,
  isTelegramChatId,
  readFinanceNotifSettings,
} from "@/lib/finance/notification-settings"
import { changeFinanceNotifSettings } from "@/lib/finance/notification-store"

const row = z.object({ enabled: z.boolean(), channels: z.array(z.enum(["inApp", "email", "telegram"])).max(3) }).partial()

/** Whatever is not named stays as it is saved: the page sends the one thing a person pressed. */
const notifSettingsSchema = z.object({
  recipientEmail: z.union([z.literal(""), z.string().trim().email().max(200)]),
  // A bot and a chat typed by hand (before 2026-12-28); an empty string is the explicit "disconnect".
  telegramBotToken: z.string().trim().max(200),
  telegramChatId: z.string().trim().max(100),
  overdue: row,
  advance: row.extend({ daysBeforeDeadline: z.number().int().min(1).max(30).optional() }),
  paymentOrders: row,
  billPayments: row,
  answers: row,
}).partial()

// GET — fetch notification settings
export const GET = withRlsAuth("finance", "read", async (_req, { orgId }) => {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  // Finance readers include the viewer role: the bot token is masked for everyone.
  return NextResponse.json({ data: exposeFinanceNotifSettings(readFinanceNotifSettings(org?.settings)) })
})

// PUT — change what is named
export const PUT = withRlsAuth("finance", "write", async (req, { orgId, userId }) => {
  let body: unknown
  try { body = await req.json() } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }
  const parsed = notifSettingsSchema.safeParse(body)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return NextResponse.json({ error: issue.message, ...(issue.path[0] === "recipientEmail" ? { code: "invalid_email" } : {}) }, { status: 400 })
  }

  const { telegramBotToken: token, telegramChatId: chat, recipientEmail, ...rows } = parsed.data
  const newToken = token === undefined || token === TELEGRAM_BOT_TOKEN_MASK ? undefined : token
  if (newToken && !isTelegramBotToken(newToken)) {
    return NextResponse.json({ error: "This is not a Telegram bot token", code: "invalid_telegram_bot_token" }, { status: 400 })
  }
  if (chat && !isTelegramChatId(chat)) {
    return NextResponse.json({ error: "This is not a Telegram chat ID", code: "invalid_telegram_chat_id" }, { status: 400 })
  }

  const { before, after } = await changeFinanceNotifSettings(orgId, (saved) => ({
    ...saved,
    recipientEmail: recipientEmail ?? saved.recipientEmail,
    overdue: { ...saved.overdue, ...rows.overdue },
    advance: { ...saved.advance, ...rows.advance },
    paymentOrders: { ...saved.paymentOrders, ...rows.paymentOrders },
    billPayments: { ...saved.billPayments, ...rows.billPayments },
    answers: { ...saved.answers, ...rows.answers },
    telegramBotToken: newToken ?? saved.telegramBotToken,
    // The mask with the group of the company's bot beside it is the page of before sending back what it was shown.
    telegramChatId: chat === undefined || (saved.telegramVia && chat === saved.telegramChatId) ? saved.telegramChatId : chat,
    telegramVia: newToken || (chat !== undefined && chat !== saved.telegramChatId) ? "" : saved.telegramVia,
  }))

  // Where an organization's payment notices go is worth a trail. Flags only —
  // neither the token nor the chat belongs in the audit log.
  const connected = (one: typeof before) => Boolean(one.telegramChatId && (one.telegramVia || one.telegramBotToken))
  if (before.telegramChatId !== after.telegramChatId || before.telegramBotToken !== after.telegramBotToken) {
    await logAudit(orgId, "finance_notification_telegram_updated", "organization", orgId, "Finance notification settings", {
      userId,
      oldValue: { telegramConnected: connected(before) },
      newValue: { telegramConnected: connected(after), tokenReplaced: before.telegramBotToken !== after.telegramBotToken, chatChanged: before.telegramChatId !== after.telegramChatId },
    })
  }
  return NextResponse.json({ data: exposeFinanceNotifSettings(after) })
})
