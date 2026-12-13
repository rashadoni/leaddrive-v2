/**
 * The journal of the platform administration and the message about a sign-in.
 *
 * Rows are only added: the database refuses to change or remove one (migration
 * 20270214090000_platform_admin_sign_in). The message goes to the Telegram the administrator chose on
 * the devices page, otherwise by e-mail; a message that did not leave never stops the sign-in.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { sendEmail } from "@/lib/email"

export const PLATFORM_EVENT_KINDS = [
  "signed_in", "sign_in_refused", "signed_out", "signed_out_everywhere",
  "device_code_sent", "device_code_wrong", "device_added", "device_removed",
  "paper_code_used", "paper_code_wrong", "paper_codes_made",
  "password_sign_in_off", "password_sign_in_on", "alerts_changed", "changed", "visit_opened", "visit_closed",
] as const
export type PlatformEventKind = (typeof PLATFORM_EVENT_KINDS)[number]

export interface PlatformRequestOrigin { ip: string | null; device: string }

export async function recordPlatformEvent(input: {
  kind: PlatformEventKind
  userId?: string | null
  detail?: Prisma.InputJsonObject
  origin?: PlatformRequestOrigin
}): Promise<void> {
  await runWithRlsBypass(() => prisma.platformEvent.create({
    data: {
      kind: input.kind,
      userId: input.userId ?? null,
      detail: input.detail,
      ip: input.origin?.ip ?? null,
      device: input.origin?.device ?? null,
    },
  }))
}

const bakuTime = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Baku", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]!)

/** Telegram of the chosen person; false when nobody is chosen, the link is gone or Telegram refused. */
async function tellInTelegram(userId: string, text: string): Promise<boolean> {
  const admin = await prisma.platformAdmin.findUnique({ where: { userId }, select: { alertUserId: true } })
  if (!admin?.alertUserId) return false
  const link = await prisma.telegramStaffLink.findFirst({
    where: { userId: admin.alertUserId, bot: { isActive: true } },
    select: { chatId: true, organizationId: true, bot: { select: { tokenCiphertext: true } } },
  })
  if (!link) return false
  const [{ sendMessage }, { decryptBotToken }, { runWithTenant }] = await Promise.all([
    import("@/lib/telegram-staff/bot-api"), import("@/lib/telegram-staff/bot-config"), import("@/lib/rls-context"),
  ])
  // The bot's token is sealed with its organization's key, which loads with that organization's context.
  const token = await runWithTenant(link.organizationId, async () => decryptBotToken(link.organizationId, link.bot.tokenCiphertext))
  await sendMessage(token, link.chatId, text)
  return true
}

export async function alertPlatformAdmin(userId: string, what: string, origin?: PlatformRequestOrigin): Promise<void> {
  const text = [
    `LeadDrive: ${what}`,
    origin ? `${origin.device}${origin.ip ? `, ${origin.ip}` : ""}` : null,
    `${bakuTime.format(new Date())} по Баку`,
    "Это не вы? Откройте управление с телефона, «Устройства», и отключите лишнее.",
  ].filter(Boolean).join("\n")
  await runWithRlsBypass(async () => {
    try {
      if (await tellInTelegram(userId, text)) return
    } catch {
      console.warn("[platform-admin] telegram alert failed")
    }
    try {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } })
      if (!user) return
      const sent = await sendEmail({
        to: user.email,
        subject: `LeadDrive: ${what}`,
        html: `<p>${escapeHtml(text).replace(/\n/g, "<br>")}</p>`,
        transactional: true,
      })
      if (!sent?.success) console.warn("[platform-admin] e-mail alert was not sent")
    } catch {
      console.warn("[platform-admin] e-mail alert failed")
    }
  })
}
