import { defaultLocale, locales, type Locale } from "@/i18n/routing"

/**
 * What the people of «Встречи» are told when the WhatsApp booking agent stops
 * answering a client because the client reached the reply limit
 * (whatsapp-reply-limit.ts).
 *
 * The owner, 2026-12-01: «если лимит заканчивался чтоб уведомление приходило
 * пользователям которые используют модуль этот по почте». The limit this
 * replaced was silent: the agent skipped the client and nobody knew.
 *
 * Pure: the bell (a client component), the notifications route and the sender
 * all read it.
 */

/** `Notification.entityType` of the row; mapped to the bookings module in the notification taxonomy. */
export const BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY = "booking_reply_limit"
export const BOOKING_REPLY_LIMIT_NOTIFICATION_KIND = "booking.replyLimitReached"

/** The conversation the client is waiting in: the entity id is the conversation. */
export function bookingReplyLimitNotificationUrl(conversationId: string | null | undefined): string {
  return conversationId ? `/inbox?conversation=${encodeURIComponent(conversationId)}` : "/inbox"
}

/**
 * The word after a number, as the language wants it. Russian has three forms («1 ответ», «2 ответа»,
 * «5 ответов», «21 ответ»), English two; on 2026-12-01 the first live notice read «получил 2 ответов».
 */
function counted(locale: "ru" | "en", n: number, forms: { one: string; few?: string; many?: string; other: string }): string {
  const category = new Intl.PluralRules(locale).select(n)
  const word = category === "one" ? forms.one : category === "few" ? forms.few ?? forms.other : category === "many" ? forms.many ?? forms.other : forms.other
  return `${n} ${word}`
}

const TEXT: Record<Locale, { title: string; message: (client: string, limit: number, days: number) => string }> = {
  ru: {
    title: "Бот записи остановлен: лимит ответов клиенту",
    message: (client, limit, days) => `Клиент ${client} получил ${counted("ru", limit, { one: "ответ", few: "ответа", many: "ответов", other: "ответа" })} бота записи в WhatsApp за ${counted("ru", days, { one: "день", few: "дня", many: "дней", other: "дня" })} — это лимит. Бот ему больше не отвечает. Ответьте клиенту сами или поднимите лимит: «Встречи → WhatsApp».`,
  },
  en: {
    title: "Booking bot stopped: reply limit for a client",
    message: (client, limit, days) => `${client} has had ${counted("en", limit, { one: "reply", other: "replies" })} from the WhatsApp booking bot in ${counted("en", days, { one: "day", other: "days" })} — that is the limit. The bot no longer answers them. Answer the client yourself or raise the limit: “Meetings → WhatsApp”.`,
  },
  az: {
    title: "Yazılış botu dayandı: müştəri üçün cavab limiti",
    message: (client, limit, days) => `${client} ${days} gündə WhatsApp yazılış botundan ${limit} cavab alıb — bu, limitdir. Bot ona daha cavab vermir. Müştəriyə özünüz cavab verin və ya limiti artırın: «Görüşlər → WhatsApp».`,
  },
}

export function bookingReplyLimitNotificationLocale(preferredLanguage: string | null | undefined): Locale {
  return locales.includes(preferredLanguage as Locale) ? (preferredLanguage as Locale) : defaultLocale
}

/** The text of one recipient's notification, in that recipient's language. */
export function bookingReplyLimitNotificationText(
  preferredLanguage: string | null | undefined,
  input: { clientName: string; limit: number; days: number },
): { title: string; message: string } {
  const text = TEXT[bookingReplyLimitNotificationLocale(preferredLanguage)]
  return { title: text.title, message: text.message(input.clientName.trim() || "—", input.limit, input.days) }
}
