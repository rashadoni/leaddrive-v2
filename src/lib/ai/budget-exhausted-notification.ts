import { defaultLocale, locales, type Locale } from "@/i18n/routing"

/**
 * What the organization's administrators are told when its monthly AI limit
 * is used up (budget-exhausted-notify.ts).
 *
 * The limit became a sum for the month on 2026-12-01 (owner: «там нужно не
 * дневной а ежемесячный»). A day's limit that ran out came back by itself the
 * next morning; a month's limit that runs out on the 12th leaves the auto
 * replies, the booking agent and Da Vinci silent for three weeks — and the
 * morning of that same day had already shown what a limit that stops the AI in
 * silence costs. So the people who can raise it are told at once.
 *
 * Pure: the bell (a client component), the notifications route and the sender
 * all read it.
 */

/** `Notification.entityType` of the row. */
export const AI_BUDGET_NOTIFICATION_ENTITY = "ai_budget"
/** Where the limit is raised: «Настройки → ИИ и расходы». */
export const AI_BUDGET_NOTIFICATION_URL = "/settings/ai-spend"

const TEXT: Record<Locale, { title: string; message: (limit: string, until: string) => string }> = {
  ru: {
    title: "Месячный лимит ИИ исчерпан",
    message: (limit, until) => `Расходы на ИИ в этом месяце дошли до лимита ${limit}. ИИ-функции — автоответы клиентам, бот записи, Da Vinci — остановлены до ${until} или пока вы не поднимете лимит: «Настройки → ИИ и расходы».`,
  },
  en: {
    title: "The monthly AI limit is used up",
    message: (limit, until) => `This month's AI spend has reached the limit of ${limit}. AI features — replies to customers, the booking bot, Da Vinci — are stopped until ${until}, or until you raise the limit: “Settings → AI & spend”.`,
  },
  az: {
    title: "Aylıq AI limiti bitib",
    message: (limit, until) => `Bu ay AI xərcləri ${limit} limitinə çatıb. AI funksiyaları — müştərilərə avtomatik cavablar, yazılış botu, Da Vinci — ${until} tarixinə qədər və ya siz limiti artırana qədər dayandırılıb: «Ayarlar → Sİ və xərclər».`,
  },
}

export function aiBudgetNotificationLocale(preferredLanguage: string | null | undefined): Locale {
  return locales.includes(preferredLanguage as Locale) ? (preferredLanguage as Locale) : defaultLocale
}

const NUMBER_LOCALE: Record<Locale, string> = { ru: "ru-RU", en: "en-US", az: "az-Latn-AZ" }

/** The text of one recipient's notification, in that recipient's language. */
export function aiBudgetNotificationText(
  preferredLanguage: string | null | undefined,
  input: { limit: number; resetsAt: string },
): { title: string; message: string } {
  const locale = aiBudgetNotificationLocale(preferredLanguage)
  const text = TEXT[locale]
  // The month is counted in UTC, so its first day is named on the UTC calendar.
  const until = new Intl.DateTimeFormat(NUMBER_LOCALE[locale], { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(input.resetsAt))
  return { title: text.title, message: text.message(`$${input.limit.toFixed(2)}`, until) }
}
