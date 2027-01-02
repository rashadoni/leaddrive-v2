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
/** The page that says the AI is stopped. The limit itself is raised by LeadDrive (/admin/tenants/[id]/ai-spend); no amount is named here. */
export const AI_BUDGET_NOTIFICATION_URL = "/settings/ai-automation"

const TEXT: Record<Locale, { title: string; message: (until: string) => string }> = {
  ru: {
    title: "Месячный лимит ИИ исчерпан",
    message: (until) => `ИИ-функции — автоответы клиентам, бот записи, Da Vinci — остановлены до ${until}: месячный лимит исчерпан. Чтобы поднять его раньше, напишите в LeadDrive.`,
  },
  en: {
    title: "The monthly AI limit is used up",
    message: (until) => `AI features — replies to customers, the booking bot, Da Vinci — are stopped until ${until}: the monthly limit is used up. To raise it earlier, write to LeadDrive.`,
  },
  az: {
    title: "Aylıq AI limiti bitib",
    message: (until) => `AI funksiyaları — müştərilərə avtomatik cavablar, yazılış botu, Da Vinci — ${until} tarixinə qədər dayandırılıb: aylıq limit bitib. Onu daha tez artırmaq üçün LeadDrive-a yazın.`,
  },
}

export function aiBudgetNotificationLocale(preferredLanguage: string | null | undefined): Locale {
  return locales.includes(preferredLanguage as Locale) ? (preferredLanguage as Locale) : defaultLocale
}

const NUMBER_LOCALE: Record<Locale, string> = { ru: "ru-RU", en: "en-US", az: "az-Latn-AZ" }

/** The text of one recipient's notification, in that recipient's language. */
export function aiBudgetNotificationText(
  preferredLanguage: string | null | undefined,
  input: { resetsAt: string },
): { title: string; message: string } {
  const locale = aiBudgetNotificationLocale(preferredLanguage)
  const text = TEXT[locale]
  // The month is counted in UTC, so its first day is named on the UTC calendar.
  const until = new Intl.DateTimeFormat(NUMBER_LOCALE[locale], { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(input.resetsAt))
  return { title: text.title, message: text.message(until) }
}
