import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { isAdmin } from "@/lib/constants"
import { prisma } from "@/lib/prisma"
import { digestSample } from "@/lib/notifications/crm-notice-text"
import { readersLanguages } from "@/lib/notifications/notify-in-language"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { DIGEST_TYPES, type DigestType } from "@/lib/digest/subscriptions"

type AiDeliverySettings = {
  telegramBotToken?: unknown
  telegramChatId?: unknown
  slackWebhookUrl?: unknown
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown_error"
}

// POST /api/v1/digest-subscriptions/test
// Body: { userId: string, type: DigestType }
// Fires a sample digest to the given user across their configured channels.
// Useful to confirm that Telegram bot token, Slack webhook, or email sender
// all work before relying on the real cron.
export const POST = withRlsAuth("core", "write", async (req, auth) => {
  if (!isAdmin(auth.role)) {
    return NextResponse.json(
      { success: false, error: "Only admins can trigger test digests" },
      { status: 403 },
    )
  }

  const body = await req.json().catch(() => ({})) as {
    userId?: string
    type?: DigestType
  }
  if (!body.userId || !body.type || !DIGEST_TYPES.includes(body.type)) {
    return NextResponse.json(
      { success: false, error: "userId + valid type required" },
      { status: 400 },
    )
  }

  const user = await prisma.user.findFirst({
    where: { id: body.userId, organizationId: auth.orgId, isActive: true },
    select: { id: true, email: true, name: true },
  })
  if (!user) {
    return NextResponse.json(
      { success: false, error: "user not found in this organization" },
      { status: 404 },
    )
  }

  const org = await prisma.organization.findUnique({
    where: { id: auth.orgId },
    select: { name: true, settings: true },
  })

  // The bell and the letter in the person's language; the organization's chats in the organization's.
  const own = digestSample(body.type, org?.name || "", (await readersLanguages(auth.orgId, [user.id]))(user.id))
  const shared = digestSample(body.type, org?.name || "", organizationLocale(org?.settings))
  const deliveries: Array<{ channel: string; ok: boolean; error?: string }> = []

  // In-app notification
  try {
    await prisma.notification.create({
      data: {
        organizationId: auth.orgId,
        userId: user.id,
        type: "info",
        title: own.title,
        message: own.message,
        entityType: "digest_test",
      },
    })
    deliveries.push({ channel: "in_app", ok: true })
  } catch (e: unknown) {
    deliveries.push({ channel: "in_app", ok: false, error: errorMessage(e) })
  }

  // Email
  if (user.email) {
    try {
      const { sendEmail } = await import("@/lib/email")
      await sendEmail({
        to: user.email,
        subject: own.title,
        html: `<h2>${own.title}</h2><p>${own.checks}</p><pre style="background:#f5f5f5;padding:12px;border-radius:6px;white-space:pre-wrap;">${own.message}</pre>`,
        organizationId: auth.orgId,
        transactional: true,
      })
      deliveries.push({ channel: "email", ok: true })
    } catch (e: unknown) {
      deliveries.push({ channel: "email", ok: false, error: errorMessage(e) })
    }
  }

  // Telegram / Slack — read the existing org AI-automation delivery config
  const settings = (org?.settings as { aiDelivery?: AiDeliverySettings } | null) || {}
  const d = settings.aiDelivery || {}
  if (typeof d.telegramBotToken === "string" && typeof d.telegramChatId === "string") {
    try {
      const tgRes = await fetch(
        `https://api.telegram.org/bot${d.telegramBotToken}/sendMessage`,
        {
          signal: AbortSignal.timeout(15_000),
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: d.telegramChatId,
            text: `${shared.title}\n\n${shared.message}`,
            parse_mode: "HTML",
          }),
        },
      )
      deliveries.push({ channel: "telegram", ok: tgRes.ok })
    } catch (e: unknown) {
      deliveries.push({ channel: "telegram", ok: false, error: errorMessage(e) })
    }
  }
  if (typeof d.slackWebhookUrl === "string" && d.slackWebhookUrl) {
    try {
      const { sendSlackNotification } = await import("@/lib/slack")
      const ok = await sendSlackNotification(d.slackWebhookUrl, {
        text: `*${shared.title}*\n${shared.message}`,
      })
      deliveries.push({ channel: "slack", ok })
    } catch (e: unknown) {
      deliveries.push({ channel: "slack", ok: false, error: errorMessage(e) })
    }
  }

  return NextResponse.json({ success: true, user: { email: user.email, name: user.name }, deliveries })
})
