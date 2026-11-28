import { z } from "zod"

/**
 * Orders written in WhatsApp (owner 2026-11-28: «Да, строй»). A WhatsApp number of the order
 * organization takes pharmacy orders when its channel settings say so: the webhook hands each
 * message to the order agent instead of the inbox's automatic replies. Server-owned
 * (channels/server-owned-settings.ts): only api/v1/pharmacy-orders/whatsapp writes it.
 *
 * `onlyFrom`: while it is not empty, only these senders are handled (the owner's first trials);
 * every other sender's message takes the ordinary inbox path.
 */
export const PHARMACY_ORDERS_SETTING_KEY = "pharmacyOrders"
export const CHAT_ORDERS_ONLY_FROM_MAX = 10

const e164 = z.string().regex(/^\+[1-9]\d{7,14}$/u)
export const chatOrdersSettingSchema = z.strictObject({
  enabled: z.boolean(),
  onlyFrom: z.array(e164).max(CHAT_ORDERS_ONLY_FROM_MAX).default([]),
})
export type ChatOrdersSetting = z.infer<typeof chatOrdersSettingSchema>

const OFF: ChatOrdersSetting = { enabled: false, onlyFrom: [] }

/** The number's setting; anything unreadable is off. */
export function chatOrdersSetting(channelSettings: unknown): ChatOrdersSetting {
  const raw = channelSettings && typeof channelSettings === "object" && !Array.isArray(channelSettings)
    ? (channelSettings as Record<string, unknown>)[PHARMACY_ORDERS_SETTING_KEY] : undefined
  const parsed = chatOrdersSettingSchema.safeParse(raw)
  return parsed.success ? parsed.data : OFF
}

/** The sender's WhatsApp id as a phone number: Meta's `wa_id` is digits without "+", a BSUID is not a phone. */
export function senderPhone(waId: string): string | null {
  const digits = waId.trim()
  return /^[1-9]\d{7,14}$/u.test(digits) ? `+${digits}` : null
}

/** Whether this number hands this sender's messages to the order agent. */
export function takesOrdersFrom(channelSettings: unknown, waId: string): boolean {
  const setting = chatOrdersSetting(channelSettings)
  if (!setting.enabled) return false
  const phone = senderPhone(waId)
  if (!phone) return false
  return setting.onlyFrom.length === 0 || setting.onlyFrom.includes(phone)
}

/** The order the conversation's current messages make: one id space with the line's calls, never a call id. */
export function chatOrderKey(conversationId: string, orderSeq: number): string {
  return `wa:${conversationId}:${orderSeq}`
}
