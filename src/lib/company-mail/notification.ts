import { defaultLocale, locales, type Locale } from "@/i18n/routing"

/**
 * What the organization's administrators are told about the company mail: it got connected while nobody
 * was looking at the page («CRM проверяет сама и пришлёт уведомление»), it stopped working because a
 * record disappeared, or the claim was given up after two weeks without the records.
 *
 * Pure: the bell (a client component), the notifications route and the sender all read it.
 */

/** `Notification.entityType` of the row — gated by the always-on «settings» module, as the AI limit is. */
export const COMPANY_MAIL_NOTIFICATION_ENTITY = "mail_domain"
/** Where the company mail lives: «Настройки → Почта компании». */
export const COMPANY_MAIL_NOTIFICATION_URL = "/settings/smtp-settings"

export type CompanyMailEvent = "verified" | "failed" | "released"

const TEXT: Record<Locale, Record<CompanyMailEvent, { title: string; message: (address: string, domain: string) => string }>> = {
  ru: {
    verified: {
      title: "Почта компании подключена",
      message: (address) => `Записи домена на месте. Письма клиентам — рассылки, письма из карточки, счета — теперь уходят с ${address}.`,
    },
    failed: {
      title: "Почта компании не работает",
      message: (_address, domain) => `Записи домена ${domain} больше не видны. Пока их нет, рассылки не уходят. Проверьте записи: «Настройки → Почта компании».`,
    },
    released: {
      title: "Подключение почты отменено",
      message: (_address, domain) => `Записи домена ${domain} не появились за две недели, и подключение отменено. Начать заново можно в «Настройки → Почта компании».`,
    },
  },
  en: {
    verified: {
      title: "Company mail is connected",
      message: (address) => `The domain records are in place. Letters to customers — campaigns, letters from a record, invoices — now leave from ${address}.`,
    },
    failed: {
      title: "Company mail stopped working",
      message: (_address, domain) => `The records of ${domain} can no longer be seen. Until they are back, campaigns do not go out. Check the records: “Settings → Company mail”.`,
    },
    released: {
      title: "Company mail connection cancelled",
      message: (_address, domain) => `The records of ${domain} did not appear in two weeks, so the connection was cancelled. You can start again in “Settings → Company mail”.`,
    },
  },
  az: {
    verified: {
      title: "Şirkət poçtu qoşuldu",
      message: (address) => `Domen qeydləri yerindədir. Müştərilərə məktublar — göndərişlər, kartdan məktublar, hesablar — artıq ${address} ünvanından gedir.`,
    },
    failed: {
      title: "Şirkət poçtu işləmir",
      message: (_address, domain) => `${domain} domeninin qeydləri artıq görünmür. Onlar qayıdana qədər göndərişlər getmir. Qeydləri yoxlayın: «Ayarlar → Şirkət poçtu».`,
    },
    released: {
      title: "Poçtun qoşulması ləğv edildi",
      message: (_address, domain) => `${domain} domeninin qeydləri iki həftə ərzində görünmədi və qoşulma ləğv edildi. Yenidən başlamaq üçün: «Ayarlar → Şirkət poçtu».`,
    },
  },
}

export function companyMailNotificationText(
  preferredLanguage: string | null | undefined,
  event: CompanyMailEvent,
  input: { address: string; domain: string },
): { title: string; message: string } {
  const locale = locales.includes(preferredLanguage as Locale) ? (preferredLanguage as Locale) : defaultLocale
  const text = TEXT[locale][event]
  return { title: text.title, message: text.message(input.address, input.domain) }
}
