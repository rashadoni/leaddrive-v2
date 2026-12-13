/**
 * The birthday message staff send a client with «Təbrik et» (owner, 2026-12-13, mockup «Ad günləri»,
 * «Давай»). The business writes its own words and its own gift once; a person sends them from their own
 * WhatsApp, so nothing goes out by itself and nothing is paid for. (A message sent automatically is
 * marketing to Meta: an approved template and its price each time.)
 *
 * Until the business has written its own, the default wishes a happy birthday in its language and
 * promises nothing: a discount is the business's to give.
 *
 * Pure: the screen shows the same text the link carries.
 */
import { defaultLocale, locales, type Locale } from "@/i18n/routing"
import { isNumberForName } from "./number-for-name"

/** Key in `organizations.settings`. */
export const BIRTHDAY_GREETING_SETTING = "bookingBirthday"
/** Where the client's name goes. */
export const GREETING_NAME = "{{name}}"
export const GREETING_MAX = 700

const DEFAULT_TEXT: Record<Locale, (company: string) => string> = {
  az: (company) => `${GREETING_NAME}, ad gününüz mübarək! Sizə can sağlığı, sevinc və uğurlar arzulayırıq.${company ? ` Hörmətlə, ${company}.` : ""}`,
  ru: (company) => `${GREETING_NAME}, с днём рождения! Желаем вам здоровья, радости и удачи.${company ? ` С уважением, ${company}.` : ""}`,
  en: (company) => `${GREETING_NAME}, happy birthday! We wish you health, joy and every success.${company ? ` Best wishes, ${company}.` : ""}`,
}

/** The organisation's own text, or null when it has not written one. */
export function readBirthdayGreeting(settings: unknown): string | null {
  const raw = settings && typeof settings === "object" ? (settings as Record<string, unknown>)[BIRTHDAY_GREETING_SETTING] : null
  const text = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>).text : null
  return typeof text === "string" && text.trim() ? text.trim().slice(0, GREETING_MAX) : null
}

export function defaultBirthdayGreeting(locale: string, company: string | null | undefined): string {
  return DEFAULT_TEXT[locales.includes(locale as Locale) ? (locale as Locale) : defaultLocale]((company ?? "").trim())
}

/**
 * The message for one client: their first name in place of `{{name}}`. A card without a name (the
 * WhatsApp number stands for it) is greeted without one, and the sentence still starts with a capital.
 */
export function birthdayGreeting(template: string, clientName: string): string {
  const first = isNumberForName(clientName) ? "" : clientName.trim().split(/\s+/)[0] ?? ""
  if (first) return template.split(GREETING_NAME).join(first)
  const text = template.split(GREETING_NAME).map((part, index) => index === 0 ? part : part.replace(/^\s*[,!:—-]?\s*/, "")).join("").trim()
  return text ? text[0].toLocaleUpperCase() + text.slice(1) : text
}

/** wa.me with the message ready to send; null without a number WhatsApp can open. */
export function greetingLink(phone: string | null, text: string): string | null {
  const base = whatsAppLink(phone)
  return base ? `${base}?text=${encodeURIComponent(text)}` : null
}

/** wa.me wants the number with its country code and nothing else. */
export function whatsAppLink(phone: string | null): string | null {
  if (!phone) return null
  let digits = phone.replace(/\D/g, "")
  if (/^0\d{9}$/.test(digits)) digits = `994${digits.slice(1)}`
  return digits.length >= 10 ? `https://wa.me/${digits}` : null
}
