import { locales, type Locale } from "@/i18n/routing"

/**
 * The morning line about clients' birthdays (owner, 2026-12-13: «завтра, если, например, поздравить»;
 * mockup «Ad günləri»): the day before, so there is time to write — and once more on the day itself
 * about those nobody has greeted yet.
 *
 * Pure: the bell (a client component), the notifications route and the sender all read it.
 */

/** `Notification.entityType` of the row; mapped to the bookings module in the notification taxonomy. */
export const BOOKING_BIRTHDAY_NOTIFICATION_ENTITY = "booking_birthday"
export const BOOKING_BIRTHDAY_NOTIFICATION_KIND = "booking.birthday"

/** The block «Ad günləri» is over the client list. */
export function bookingBirthdayNotificationUrl(): string {
  return "/meetings/clients"
}

const SHOWN = 5

const TEXT: Record<Locale, {
  tomorrow: (name: string) => string
  tomorrowMany: (count: number) => string
  today: (name: string) => string
  todayMany: (count: number) => string
  alsoToday: (names: string) => string
  more: (count: number) => string
  how: string
}> = {
  az: {
    tomorrow: (name) => `Sabah ad günü: ${name}`,
    tomorrowMany: (count) => `Sabah ${count} müştərinin ad günüdür`,
    today: (name) => `Bu gün ad günü: ${name}`,
    todayMany: (count) => `Bu gün ${count} müştərinin ad günüdür`,
    alsoToday: (names) => `Bu gün hələ təbrik edilməyib: ${names}.`,
    more: (count) => `və daha ${count}`,
    how: "«Görüşlər → Müştərilər»də «Təbrik et» düyməsi hazır mətnlə WhatsApp-ı açır.",
  },
  ru: {
    tomorrow: (name) => `Завтра день рождения: ${name}`,
    tomorrowMany: (count) => `Завтра дни рождения, клиентов: ${count}`,
    today: (name) => `Сегодня день рождения: ${name}`,
    todayMany: (count) => `Сегодня дни рождения, клиентов: ${count}`,
    alsoToday: (names) => `Сегодня ещё не поздравили: ${names}.`,
    more: (count) => `и ещё ${count}`,
    how: "«Встречи → Клиенты», кнопка «Поздравить» откроет WhatsApp с готовым текстом.",
  },
  en: {
    tomorrow: (name) => `Birthday tomorrow: ${name}`,
    tomorrowMany: (count) => `Birthdays tomorrow: ${count} clients`,
    today: (name) => `Birthday today: ${name}`,
    todayMany: (count) => `Birthdays today: ${count} clients`,
    alsoToday: (names) => `Not greeted yet today: ${names}.`,
    more: (count) => `and ${count} more`,
    how: "In “Meetings → Clients” the “Say happy birthday” button opens WhatsApp with the text ready.",
  },
}

/** One recipient's notice, in their language (`fallback` — the organisation's); null when there is nobody to name. */
export function bookingBirthdayNotificationText(
  preferredLanguage: string | null | undefined,
  fallback: Locale,
  input: { tomorrow: string[]; today: string[] },
): { title: string; message: string } | null {
  const text = TEXT[locales.includes(preferredLanguage as Locale) ? (preferredLanguage as Locale) : fallback]
  const list = (names: string[]) => [names.slice(0, SHOWN).join(", "), ...(names.length > SHOWN ? [text.more(names.length - SHOWN)] : [])].join(" ")
  const { tomorrow, today } = input
  if (!tomorrow.length && !today.length) return null
  const first = tomorrow.length ? tomorrow : today
  const title = first.length === 1
    ? (tomorrow.length ? text.tomorrow : text.today)(first[0])
    : (tomorrow.length ? text.tomorrowMany : text.todayMany)(first.length)
  return {
    title,
    message: [
      ...(first.length > 1 ? [`${list(first)}.`] : []),
      ...(tomorrow.length && today.length ? [text.alsoToday(list(today))] : []),
      text.how,
    ].join(" "),
  }
}
