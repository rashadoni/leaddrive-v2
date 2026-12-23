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

/** Where a person can still write when the CRM cannot: these apps have no such limit. On WhatsApp it is a template. */
const APP_NAME: Record<string, string> = { facebook: "Messenger", instagram: "Instagram" }

/**
 * The task an employee gets instead of an automatic reminder: the title is the task's own title, the message its
 * description. `holder` — the silent customer's conversation is theirs; `window` — the channel takes no more
 * automatic words (Meta's 23 hours), and somebody has to write by hand or call.
 */
export function silentCustomerTaskNotice(input: { customer: string; channel: string; minutes: number; because?: "holder" | "window" }): NoticeText {
  const channel = channelName(input.channel)
  const customer = input.customer.trim() || "—"
  const span = silentFor(input.minutes)
  const app = APP_NAME[input.channel.toLowerCase()]
  const why: Record<Locale, string> = input.because === "window"
    ? {
        az: `${channel} 23 saatdan sonra avtomatik mesajı qəbul etmir. Müştəriyə zəng edin və ya ${app ? `${app} tətbiqindən özünüz yazın` : "yazışmadan şablon göndərin"}.`,
        ru: `${channel} после 23 часов не принимает автоматические сообщения. Позвоните клиенту или ${app ? `напишите сами из приложения ${app}` : "отправьте шаблон из переписки"}.`,
        en: `${channel} takes no automatic message after 23 hours. Call the customer, or ${app ? `write yourself from the ${app} app` : "send a template from the conversation"}.`,
      }
    : {
        az: `${channel} yazışması sizdədir, ona görə müştəriyə avtomatik xatırlatma getmədi.`,
        ru: `Переписка в ${channel} назначена вам, поэтому автоматическое напоминание клиенту не ушло.`,
        en: `The ${channel} conversation is yours, so no automatic reminder went to the customer.`,
      }
  return say({
    az: { title: `${customer} ${span.n} ${span.days ? "gündür" : "saatdır"} susur — yazın və ya zəng edin`, message: why.az },
    ru: { title: `${customer} молчит ${span.n} ${span.days ? "дн." : "ч"} — напишите или позвоните`, message: why.ru },
    en: { title: `${customer} has been silent for ${span.n} ${span.days ? "d" : "h"} — write or call`, message: why.en },
  })
}
