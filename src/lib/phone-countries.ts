/**
 * Countries a phone number is written for, with how many digits a number has
 * after the country code (owner, 2026-12-08: «сделай полноценную форму с кодом
 * страны и по умолчанию чтоб был азербайджанский флаг и названием» — his own
 * agent card held +994 77 320 10 0, one digit short, and nothing said so).
 *
 * One list for the form and for the server: the form offers these countries
 * and counts the digits as they are typed, the server refuses a number whose
 * country is here and whose length is not. A country code that is not in the
 * list keeps the general E.164 rule (7–15 digits in all) — a person abroad
 * is never refused for being somewhere we did not list.
 */

export type PhoneCountry = {
  /** ISO 3166-1 alpha-2, also the flag. */
  iso: string
  /** Country calling code, digits only. */
  dial: string
  /** Digits after the country code: the shortest and the longest real number. */
  min: number
  max: number
  /** Numbers that begin with 0 after the code (Italy's landlines): the field must not drop it. */
  keepsZero?: boolean
  names: { az: string; ru: string; en: string }
}

/** Azerbaijan first: every company on the platform today is Azerbaijani. */
export const DEFAULT_PHONE_COUNTRY = "AZ"

export const PHONE_COUNTRIES: readonly PhoneCountry[] = [
  { iso: "AZ", dial: "994", min: 9, max: 9, names: { az: "Azərbaycan", ru: "Азербайджан", en: "Azerbaijan" } },
  { iso: "TR", dial: "90", min: 10, max: 10, names: { az: "Türkiyə", ru: "Турция", en: "Türkiye" } },
  { iso: "GE", dial: "995", min: 9, max: 9, names: { az: "Gürcüstan", ru: "Грузия", en: "Georgia" } },
  { iso: "RU", dial: "7", min: 10, max: 10, names: { az: "Rusiya", ru: "Россия", en: "Russia" } },
  { iso: "KZ", dial: "7", min: 10, max: 10, names: { az: "Qazaxıstan", ru: "Казахстан", en: "Kazakhstan" } },
  { iso: "UZ", dial: "998", min: 9, max: 9, names: { az: "Özbəkistan", ru: "Узбекистан", en: "Uzbekistan" } },
  { iso: "TM", dial: "993", min: 8, max: 8, names: { az: "Türkmənistan", ru: "Туркменистан", en: "Turkmenistan" } },
  { iso: "KG", dial: "996", min: 9, max: 9, names: { az: "Qırğızıstan", ru: "Киргизия", en: "Kyrgyzstan" } },
  { iso: "TJ", dial: "992", min: 9, max: 9, names: { az: "Tacikistan", ru: "Таджикистан", en: "Tajikistan" } },
  { iso: "UA", dial: "380", min: 9, max: 9, names: { az: "Ukrayna", ru: "Украина", en: "Ukraine" } },
  { iso: "BY", dial: "375", min: 9, max: 9, names: { az: "Belarus", ru: "Беларусь", en: "Belarus" } },
  { iso: "IR", dial: "98", min: 10, max: 10, names: { az: "İran", ru: "Иран", en: "Iran" } },
  { iso: "AE", dial: "971", min: 8, max: 9, names: { az: "BƏƏ", ru: "ОАЭ", en: "United Arab Emirates" } },
  { iso: "SA", dial: "966", min: 9, max: 9, names: { az: "Səudiyyə Ərəbistanı", ru: "Саудовская Аравия", en: "Saudi Arabia" } },
  { iso: "QA", dial: "974", min: 8, max: 8, names: { az: "Qətər", ru: "Катар", en: "Qatar" } },
  { iso: "IL", dial: "972", min: 8, max: 9, names: { az: "İsrail", ru: "Израиль", en: "Israel" } },
  { iso: "DE", dial: "49", min: 7, max: 12, names: { az: "Almaniya", ru: "Германия", en: "Germany" } },
  { iso: "GB", dial: "44", min: 9, max: 10, names: { az: "Böyük Britaniya", ru: "Великобритания", en: "United Kingdom" } },
  { iso: "FR", dial: "33", min: 9, max: 9, names: { az: "Fransa", ru: "Франция", en: "France" } },
  { iso: "IT", dial: "39", min: 6, max: 11, keepsZero: true, names: { az: "İtaliya", ru: "Италия", en: "Italy" } },
  { iso: "ES", dial: "34", min: 9, max: 9, names: { az: "İspaniya", ru: "Испания", en: "Spain" } },
  { iso: "NL", dial: "31", min: 9, max: 9, names: { az: "Niderland", ru: "Нидерланды", en: "Netherlands" } },
  { iso: "PL", dial: "48", min: 9, max: 9, names: { az: "Polşa", ru: "Польша", en: "Poland" } },
  { iso: "US", dial: "1", min: 10, max: 10, names: { az: "ABŞ", ru: "США", en: "United States" } },
  { iso: "CA", dial: "1", min: 10, max: 10, names: { az: "Kanada", ru: "Канада", en: "Canada" } },
  { iso: "CN", dial: "86", min: 11, max: 11, names: { az: "Çin", ru: "Китай", en: "China" } },
  { iso: "IN", dial: "91", min: 10, max: 10, names: { az: "Hindistan", ru: "Индия", en: "India" } },
] as const

/** The flag emoji of a two-letter country code. */
export function flagOf(iso: string): string {
  return String.fromCodePoint(...[...iso.toUpperCase()].map(letter => 0x1f1e6 + letter.charCodeAt(0) - 65))
}

export function phoneCountry(iso: string): PhoneCountry {
  return PHONE_COUNTRIES.find(country => country.iso === iso) ?? PHONE_COUNTRIES[0]
}

/**
 * The listed country whose code a whole number («+» and digits) starts with —
 * the longest code wins (+994 is not +99…). Codes several countries share
 * (+7, +1) give the first of them; their lengths are the same.
 */
export function countryOfNumber(value: string): PhoneCountry | null {
  const digits = value.replace(/\D/g, "")
  let best: PhoneCountry | null = null
  for (const country of PHONE_COUNTRIES) {
    if (digits.startsWith(country.dial) && (!best || country.dial.length > best.dial.length)) best = country
  }
  return best
}

/**
 * A whole number: «+», a country code, and — for a listed country — exactly
 * as many digits as its numbers have; for any other code, 7–15 digits in all.
 */
export function isWholePhoneNumber(value: string): boolean {
  const phone = value.trim()
  if (!/^\+[1-9]\d{6,14}$/.test(phone)) return false
  const country = countryOfNumber(phone)
  if (!country) return true
  const national = phone.length - 1 - country.dial.length
  return national >= country.min && national <= country.max
}
