import { defaultLocale, locales, type Locale } from "@/i18n/routing"

/**
 * What an organization's administrators are told about one of its WhatsApp numbers without anybody asking:
 * Meta stopped accepting the number's key, the key works again, the key runs out within a week — and, for
 * the number LeadDrive itself writes from, that Meta approved or refused a signing template.
 *
 * Owner, 2026-12-22 («Сделать оба»). The key of the number every sign-in and signing code goes from expired on
 * 21.12 at 12:12 UTC, and for 28 hours nobody was told: it was found by chance, while a help video was
 * being recorded.
 *
 * Pure: the bell (a client component), the notifications route and the watch all read it.
 */

/** `Notification.entityType` of the row — under the always-on «settings» module, as the company mail's is. */
export const WHATSAPP_NUMBER_NOTIFICATION_ENTITY = "whatsapp_number"
/** Where a number's key is replaced: «Настройки → Каналы». */
export const WHATSAPP_NUMBER_NOTIFICATION_URL = "/settings/channels"
/**
 * The kind of the one notice that rings the phone: the key died. The «Settings» section pushes nothing by
 * default, and a section nobody ever opened the preferences of would have swallowed the very notice this
 * exists for — so the kind is on for everybody (lib/notifications/prefs, KINDS_ON_UNLESS_SWITCHED_OFF). It has
 * no entry in NOTIFICATION_KINDS on purpose, like the AI limit's: an outage told to administrators a few
 * times a year needs no switch, and one switch must not put a «Settings» section into everyone's preferences.
 */
export const WHATSAPP_KEY_DEAD_NOTIFICATION_KIND = "whatsapp.key_dead"

export type WhatsAppKeyEvent = "dead" | "still_dead" | "works" | "expires_soon"

type KeyInput = {
  /** The number as its organization named it. */
  number: string
  /** The number LeadDrive writes from for every company: sign-in codes, signing codes and links. */
  platform: boolean
  /** Whole days left, for `expires_soon`. */
  days?: number
}

const KEY_TEXT: Record<Locale, {
  title: Record<WhatsAppKeyEvent, string>
  dead: (number: string) => string
  works: (number: string) => string
  expires: (number: string, days: number) => string
  platform: string
}> = {
  ru: {
    title: {
      dead: "Ключ WhatsApp перестал работать",
      still_dead: "Ключ WhatsApp всё ещё не работает",
      works: "Ключ WhatsApp снова работает",
      expires_soon: "Ключ WhatsApp скоро истечёт",
    },
    dead: (number) => `Meta больше не принимает ключ номера «${number}»: сообщения с него не уходят. Выпустите новый ключ в Meta и вставьте его у этого номера в «Настройки → Каналы».`,
    works: (number) => `Meta снова принимает ключ номера «${number}». Сообщения уходят.`,
    expires: (number, days) => `Ключ номера «${number}» истекает через ${days} дн. После этого сообщения с него перестанут уходить. Выпустите бессрочный ключ в Meta и вставьте его у этого номера в «Настройки → Каналы».`,
    platform: "С этого номера уходят коды входа и подписи всем клиентам.",
  },
  en: {
    title: {
      dead: "WhatsApp key stopped working",
      still_dead: "WhatsApp key is still not working",
      works: "WhatsApp key works again",
      expires_soon: "WhatsApp key expires soon",
    },
    dead: (number) => `Meta no longer accepts the key of “${number}”: messages from it are not going out. Issue a new key in Meta and paste it at this number in “Settings → Channels”.`,
    works: (number) => `Meta accepts the key of “${number}” again. Messages are going out.`,
    expires: (number, days) => `The key of “${number}” expires in ${days} day(s). After that its messages stop going out. Issue a key that never expires in Meta and paste it at this number in “Settings → Channels”.`,
    platform: "Every customer's sign-in and signing codes go from this number.",
  },
  az: {
    title: {
      dead: "WhatsApp açarı işləmir",
      still_dead: "WhatsApp açarı hələ də işləmir",
      works: "WhatsApp açarı yenidən işləyir",
      expires_soon: "WhatsApp açarının vaxtı bitir",
    },
    dead: (number) => `Meta «${number}» nömrəsinin açarını artıq qəbul etmir: bu nömrədən mesajlar getmir. Meta-da yeni açar yaradın və onu «Ayarlar → Kanallar» bölməsində bu nömrəyə yapışdırın.`,
    works: (number) => `Meta «${number}» nömrəsinin açarını yenidən qəbul edir. Mesajlar gedir.`,
    expires: (number, days) => `«${number}» nömrəsinin açarının vaxtı ${days} gün sonra bitir. Bundan sonra bu nömrədən mesajlar getməyəcək. Meta-da müddətsiz açar yaradın və onu «Ayarlar → Kanallar» bölməsində bu nömrəyə yapışdırın.`,
    platform: "Bütün müştərilərin giriş və imza kodları bu nömrədən gedir.",
  },
}

const localeOf = (preferred: string | null | undefined): Locale =>
  locales.includes(preferred as Locale) ? (preferred as Locale) : defaultLocale

export function whatsAppKeyNotificationText(
  preferredLanguage: string | null | undefined,
  event: WhatsAppKeyEvent,
  input: KeyInput,
): { title: string; message: string } {
  const text = KEY_TEXT[localeOf(preferredLanguage)]
  const body = event === "works" ? text.works(input.number)
    : event === "expires_soon" ? text.expires(input.number, Math.max(1, input.days ?? 1))
    : text.dead(input.number)
  // The reader of the platform's number is told what stops with it; «works again» needs no such line.
  const message = input.platform && event !== "works" ? `${body} ${text.platform}` : body
  return { title: text.title[event], message }
}

/** The two templates a signing message needs: the invitation with the link, the signed copy as a file. */
export type SigningTemplateKind = "invitation" | "copy"
export type SigningTemplateEvent = "approved" | "rejected"

const TEMPLATE_TEXT: Record<Locale, Record<SigningTemplateEvent, Record<SigningTemplateKind, { title: string; message: (language: string) => string }>>> = {
  ru: {
    approved: {
      invitation: { title: "Ссылки на подпись теперь уходят в WhatsApp", message: () => "Meta одобрила шаблон приглашения на подпись. Подписант с номером телефона получает ссылку в WhatsApp, а не только письмом." },
      copy: { title: "Подписанный экземпляр теперь уходит в WhatsApp", message: () => "Meta одобрила шаблон подписанного экземпляра. Когда документ подписан всеми, файл приходит подписантам в WhatsApp." },
    },
    rejected: {
      invitation: { title: "Meta отклонила шаблон приглашения на подпись", message: (language) => `Шаблон на языке «${language}» отклонён. Ссылки на подпись на этом языке уходят письмом, как раньше. Текст шаблона нужно изменить и подать заново.` },
      copy: { title: "Meta отклонила шаблон подписанного экземпляра", message: (language) => `Шаблон на языке «${language}» отклонён. Подписанный экземпляр на этом языке уходит письмом, как раньше. Текст шаблона нужно изменить и подать заново.` },
    },
  },
  en: {
    approved: {
      invitation: { title: "Signing links now go out in WhatsApp", message: () => "Meta approved the signing invitation template. A signer with a phone number gets the link in WhatsApp, not only by e-mail." },
      copy: { title: "The signed copy now goes out in WhatsApp", message: () => "Meta approved the signed copy template. Once everybody has signed, the file reaches the signers in WhatsApp." },
    },
    rejected: {
      invitation: { title: "Meta refused the signing invitation template", message: (language) => `The template in “${language}” was refused. Signing links in that language go by e-mail, as before. Its wording has to be changed and submitted again.` },
      copy: { title: "Meta refused the signed copy template", message: (language) => `The template in “${language}” was refused. The signed copy in that language goes by e-mail, as before. Its wording has to be changed and submitted again.` },
    },
  },
  az: {
    approved: {
      invitation: { title: "İmza keçidləri artıq WhatsApp-da gedir", message: () => "Meta imzaya dəvət şablonunu təsdiqlədi. Telefon nömrəsi olan imzalayan keçidi təkcə məktubla yox, WhatsApp-da da alır." },
      copy: { title: "İmzalanmış nüsxə artıq WhatsApp-da gedir", message: () => "Meta imzalanmış nüsxə şablonunu təsdiqlədi. Sənədi hamı imzalayanda fayl imzalayanlara WhatsApp-da gəlir." },
    },
    rejected: {
      invitation: { title: "Meta imzaya dəvət şablonunu rədd etdi", message: (language) => `«${language}» dilindəki şablon rədd edildi. Bu dildə imza keçidləri əvvəlki kimi məktubla gedir. Şablonun mətni dəyişdirilib yenidən göndərilməlidir.` },
      copy: { title: "Meta imzalanmış nüsxə şablonunu rədd etdi", message: (language) => `«${language}» dilindəki şablon rədd edildi. Bu dildə imzalanmış nüsxə əvvəlki kimi məktubla gedir. Şablonun mətni dəyişdirilib yenidən göndərilməlidir.` },
    },
  },
}

export function signingTemplateNotificationText(
  preferredLanguage: string | null | undefined,
  event: SigningTemplateEvent,
  input: { kind: SigningTemplateKind; language: string },
): { title: string; message: string } {
  const text = TEMPLATE_TEXT[localeOf(preferredLanguage)][event][input.kind]
  return { title: text.title, message: text.message(input.language) }
}
