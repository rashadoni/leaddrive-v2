import { defaultLocale, locales, type Locale } from "@/i18n/routing"
import { formatDate, formatTime } from "@/lib/format-date"

/**
 * What the people who can confirm it are told when a time a WhatsApp client
 * chose is held for a person instead of booked (whatsapp-rules.ts) — the queue
 * «Ждут подтверждения» on «Встречи».
 *
 * The owner, 2026-12-13, asking for «только после подтверждения» on every
 * booking. Until then nobody was told at all: the request waited on the
 * meetings screen for whoever happened to open it, while the client had been
 * promised «Администратор подтвердит, и мы напишем».
 *
 * Pure: the bell (a client component), the notifications route and the sender
 * all read it.
 */

/** `Notification.entityType` of the row; mapped to the bookings module in the notification taxonomy. */
export const BOOKING_REQUEST_NOTIFICATION_ENTITY = "booking_request"
export const BOOKING_REQUEST_NOTIFICATION_KIND = "booking.requestPending"

/** The queue is on the meetings screen; the entity id is the held offer. */
export function bookingRequestNotificationUrl(): string {
  return "/meetings"
}

export interface BookingRequestNotice {
  clientName: string
  clientPhone: string | null
  serviceTitle: string | null
  hostName: string | null
  startsAt: Date
  timezone: string
}

const TEXT: Record<Locale, {
  title: string
  message: (input: { client: string; service: string; when: string; host: string | null }) => string
}> = {
  ru: {
    title: "Клиент ждёт подтверждения записи",
    message: ({ client, service, when, host }) => `${client} — «${service}», ${when}${host ? `, мастер ${host}` : ""}. Подтвердите или отклоните во «Встречах».`,
  },
  en: {
    title: "A client is waiting for you to confirm a booking",
    message: ({ client, service, when, host }) => `${client} — “${service}”, ${when}${host ? `, with ${host}` : ""}. Confirm or decline it in Meetings.`,
  },
  az: {
    title: "Müştəri yazılışın təsdiqini gözləyir",
    message: ({ client, service, when, host }) => `${client} — «${service}», ${when}${host ? `, usta ${host}` : ""}. «Görüşlər»də təsdiqləyin və ya imtina edin.`,
  },
}

export function bookingRequestNotificationLocale(preferredLanguage: string | null | undefined): Locale {
  return locales.includes(preferredLanguage as Locale) ? (preferredLanguage as Locale) : defaultLocale
}

/** The text of one recipient's notification, in that recipient's language and on the salon's clock. */
export function bookingRequestNotificationText(
  preferredLanguage: string | null | undefined,
  input: BookingRequestNotice,
): { title: string; message: string } {
  const locale = bookingRequestNotificationLocale(preferredLanguage)
  const text = TEXT[locale]
  const name = input.clientName.trim()
  const client = name && input.clientPhone ? `${name} (${input.clientPhone})` : name || input.clientPhone || "WhatsApp"
  const day = formatDate(input.startsAt, locale, { weekday: "short", day: "numeric", month: "long", timeZone: input.timezone })
  const time = formatTime(input.startsAt, locale, { hour: "2-digit", minute: "2-digit", timeZone: input.timezone })
  return {
    title: text.title,
    message: text.message({ client, service: input.serviceTitle?.trim() || "—", when: `${day}, ${time}`, host: input.hostName?.trim() || null }),
  }
}
