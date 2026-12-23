/**
 * What «Susan müştərilər» says to an employee — in the reader's language (lib/inbox/follow-ups).
 *
 * A file of its own, re-exported by notifications/crm-notice-text (where every notice of the CRM is listed and
 * checked), for the reason unanswered-alert-words is one: the rule's screen shows these words in its preview.
 *
 * Pure. The customer's name, never the customer's words.
 */
import { defaultLocale, type Locale } from "@/i18n/routing"

type NoticeWords = { title: string; message: string }
type NoticeText = (locale: Locale) => NoticeWords

const say = (texts: Record<Locale, NoticeWords>): NoticeText => (locale) => texts[locale] ?? texts[defaultLocale]

const CHANNEL_NAME: Record<string, string> = {
  facebook: "Messenger", instagram: "Instagram", whatsapp: "WhatsApp", telegram: "Telegram", tiktok: "TikTok",
}
const channelName = (channel: string) => CHANNEL_NAME[channel.toLowerCase()] ?? channel

/** «3 hours» up to two days, then whole days — as the rule itself counts a silence. */
function silentFor(minutes: number): { n: number; days: boolean } {
  const hours = Math.max(1, Math.round(minutes / 60))
  return hours < 48 ? { n: hours, days: false } : { n: Math.round(hours / 24), days: true }
}

/**
 * The task an employee gets instead of an automatic reminder, when the silent customer's conversation is theirs:
 * the title is the task's own title, the message its description.
 */
export function silentCustomerTaskNotice(input: { customer: string; channel: string; minutes: number }): NoticeText {
  const channel = channelName(input.channel)
  const customer = input.customer.trim() || "—"
  const span = silentFor(input.minutes)
  return say({
    az: {
      title: `${customer} ${span.n} ${span.days ? "gündür" : "saatdır"} susur — yazın və ya zəng edin`,
      message: `${channel} yazışması sizdədir, ona görə müştəriyə avtomatik xatırlatma getmədi.`,
    },
    ru: {
      title: `${customer} молчит ${span.n} ${span.days ? "дн." : "ч"} — напишите или позвоните`,
      message: `Переписка в ${channel} назначена вам, поэтому автоматическое напоминание клиенту не ушло.`,
    },
    en: {
      title: `${customer} has been silent for ${span.n} ${span.days ? "d" : "h"} — write or call`,
      message: `The ${channel} conversation is yours, so no automatic reminder went to the customer.`,
    },
  })
}
