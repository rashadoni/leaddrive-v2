/**
 * What «Клиент без ответа N минут» says in the bell, the push and the employees' bot — in the reader's language.
 *
 * A file of its own (re-exported by notifications/crm-notice-text, where every notice of the CRM is listed and
 * checked): the alert's settings screen shows these very words in its live example, and a browser must not download
 * every notice the CRM has for the sake of three.
 *
 * Pure. The customer's name, never the customer's words: the push lights a locked screen.
 */
import { defaultLocale, type Locale } from "@/i18n/routing"

type NoticeWords = { title: string; message: string }
type NoticeText = (locale: Locale) => NoticeWords

const say = (texts: Record<Locale, NoticeWords>): NoticeText => (locale) => texts[locale] ?? texts[defaultLocale]

const CHANNEL_NAME: Record<string, string> = {
  facebook: "Facebook", instagram: "Instagram", whatsapp: "WhatsApp", telegram: "Telegram", tiktok: "TikTok", vkontakte: "VKontakte", sms: "SMS", email: "E-mail",
}
const channelName = (channel: string) => CHANNEL_NAME[channel.toLowerCase()] ?? channel

/**
 * «Клиент без ответа N минут» (src/lib/inbox/unanswered-alert): one customer who has waited — the first notice, or
 * the second one to another person when the first brought no answer. The customer's name, never the customer's words:
 * the push lights a locked screen.
 */
export function customerUnansweredNotice(input: { minutes: number; customer: string; channel: string; owner: string | null; again: boolean }): NoticeText {
  const channel = channelName(input.channel)
  const customer = input.customer.trim() || "—"
  return say({
    az: {
      title: input.again ? `Hələ də cavab yoxdur: ${input.minutes} dəq` : `Müştəri ${input.minutes} dəq cavabsızdır`,
      message: `${customer} · ${channel} · ${input.owner ? `Məsul: ${input.owner}` : "Məsul yoxdur"}`,
    },
    ru: {
      title: input.again ? `Ответа всё ещё нет: ${input.minutes} мин` : `Клиент ${input.minutes} мин без ответа`,
      message: `${customer} · ${channel} · ${input.owner ? `Ответственный: ${input.owner}` : "Никому не назначена"}`,
    },
    en: {
      title: input.again ? `Still no answer: ${input.minutes} min` : `A customer has waited ${input.minutes} min`,
      message: `${customer} · ${channel} · ${input.owner ? `Assigned to ${input.owner}` : "Assigned to nobody"}`,
    },
  })
}

/** Several customers came due at once: one line instead of a notice each. */
export function customersUnansweredNotice(input: { count: number; minutes: number }): NoticeText {
  return say({
    az: { title: `${input.count} müştəri ${input.minutes} dəqiqədən çox gözləyir`, message: "Gələn qutusunda «Cavab gözləyir» siyahısını açın" },
    ru: { title: `Клиентов без ответа дольше ${input.minutes} мин: ${input.count}`, message: "Откройте «Ждут ответа» во входящих" },
    en: { title: `${input.count} customers have waited over ${input.minutes} min`, message: "Open «Awaiting reply» in the inbox" },
  })
}

/** Customers who wrote while the company was closed, said once when it opens. */
export function customersWroteOffHoursNotice(input: { count: number }): NoticeText {
  return say({
    az: { title: `İş vaxtından kənar ${input.count} müştəri yazıb`, message: "Cavab gözləyirlər — gələn qutusunda «Cavab gözləyir» siyahısını açın" },
    ru: { title: `Пока вы не работали, написали клиенты: ${input.count}`, message: "Они ждут ответа — откройте «Ждут ответа» во входящих" },
    en: { title: `${input.count} customers wrote while you were closed`, message: "They are waiting — open «Awaiting reply» in the inbox" },
  })
}
