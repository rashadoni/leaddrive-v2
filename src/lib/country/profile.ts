/**
 * The country a company works in (owner, 2027-01-01: «то что мы сделали по правилам Азербайджана, можем сделать по правилам
 * Европы и СНГ… и США также»). The first layer: what every country needs before any law — the money, the clock and the tax an
 * invoice speaks of. Payroll, the chart of accounts and HR papers are NOT here: those stay by the law of Azerbaijan until a
 * local accountant answers for another country.
 *
 * `Organization.settings.country` holds the two letters. Unsaid is Azerbaijan: every company made before this day is there, and
 * nothing of theirs moves.
 *
 * Pure: provisioning, the routes and the pages read it.
 */
export const COUNTRY_SETTING = "country"
export const HOME_COUNTRY = "AZ"

export interface CountryProfile {
  currency: string
  /** Where most of its companies are; a country of several zones takes the browser's own when it is known. */
  timezone: string
  /**
   * The standard VAT rate, in percent: what a tax step offers, never what is charged unasked. null — there is no VAT, it
   * depends on the state or the province, or we have not checked it: the person types the rate.
   */
  vat: number | null
}

/** Rates as of January 2027. Kazakhstan 16 and Russia 22 — from 2026. A rate nobody checked is null, not a guess. */
const PROFILES: Readonly<Record<string, CountryProfile>> = {
  AZ: { currency: "AZN", timezone: "Asia/Baku", vat: 18 },
  TR: { currency: "TRY", timezone: "Europe/Istanbul", vat: 20 },
  GE: { currency: "GEL", timezone: "Asia/Tbilisi", vat: 18 },
  RU: { currency: "RUB", timezone: "Europe/Moscow", vat: 22 },
  KZ: { currency: "KZT", timezone: "Asia/Almaty", vat: 16 },
  UZ: { currency: "UZS", timezone: "Asia/Tashkent", vat: 12 },
  TM: { currency: "TMT", timezone: "Asia/Ashgabat", vat: null },
  KG: { currency: "KGS", timezone: "Asia/Bishkek", vat: 12 },
  TJ: { currency: "TJS", timezone: "Asia/Dushanbe", vat: null },
  UA: { currency: "UAH", timezone: "Europe/Kyiv", vat: 20 },
  BY: { currency: "BYN", timezone: "Europe/Minsk", vat: 20 },
  AE: { currency: "AED", timezone: "Asia/Dubai", vat: 5 },
  SA: { currency: "SAR", timezone: "Asia/Riyadh", vat: 15 },
  QA: { currency: "QAR", timezone: "Asia/Qatar", vat: null },
  IL: { currency: "ILS", timezone: "Asia/Jerusalem", vat: 18 },
  DE: { currency: "EUR", timezone: "Europe/Berlin", vat: 19 },
  GB: { currency: "GBP", timezone: "Europe/London", vat: 20 },
  FR: { currency: "EUR", timezone: "Europe/Paris", vat: 20 },
  IT: { currency: "EUR", timezone: "Europe/Rome", vat: 22 },
  ES: { currency: "EUR", timezone: "Europe/Madrid", vat: 21 },
  NL: { currency: "EUR", timezone: "Europe/Amsterdam", vat: 21 },
  PL: { currency: "PLN", timezone: "Europe/Warsaw", vat: 23 },
  US: { currency: "USD", timezone: "America/New_York", vat: null },
  CA: { currency: "CAD", timezone: "America/Toronto", vat: null },
  CN: { currency: "CNY", timezone: "Asia/Shanghai", vat: null },
  IN: { currency: "INR", timezone: "Asia/Kolkata", vat: null },
}
export const COUNTRY_CODES = Object.keys(PROFILES)

/** A country not in the list: dollars and the clock of the world, which the person changes in the settings. */
const ELSEWHERE: CountryProfile = { currency: "USD", timezone: "UTC", vat: null }

const codeOf = (value: unknown): string | null => {
  const code = typeof value === "string" ? value.trim().toUpperCase() : ""
  return /^[A-Z]{2}$/.test(code) ? code : null
}

/** `settings` — `Organization.settings` as stored. */
export const companyCountry = (settings: unknown): string =>
  codeOf(((settings ?? {}) as Record<string, unknown>)[COUNTRY_SETTING]) ?? HOME_COUNTRY

export const countryProfile = (country: string): CountryProfile => PROFILES[country] ?? ELSEWHERE

/**
 * The rate of a company that has not said whether it pays VAT, as a fraction. At home it has always been 18 %; anywhere else
 * it is nothing: an invoice must not charge another country's tax because nobody opened the settings.
 */
export const unsaidVatRate = (settings: unknown): number => (companyCountry(settings) === HOME_COUNTRY ? 0.18 : 0)

/** The rate offered where VAT was asked for and no rate is written. */
export const offeredVatRate = (settings: unknown): number => (countryProfile(companyCountry(settings)).vat ?? 0) / 100

const isZone = (zone: string): boolean => {
  try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true } catch { return false }
}
/** The clock of a new company: the browser's own, when it says one that exists; else the country's. */
export function zoneFor(country: string, browser: unknown): string {
  return typeof browser === "string" && browser.length <= 64 && browser.includes("/") && isZone(browser) ? browser : countryProfile(country).timezone
}

/** The one currency a company abroad starts with. Rates to others are not made up: an administrator adds what they use. */
export function startingCurrencies(country: string): { code: string; name: string; symbol: string; exchangeRate: number; isBase: boolean }[] {
  const code = countryProfile(country).currency
  const parts = new Intl.NumberFormat("en", { style: "currency", currency: code, currencyDisplay: "narrowSymbol" }).formatToParts(0)
  return [{
    code,
    name: new Intl.DisplayNames(["en"], { type: "currency" }).of(code) ?? code,
    // Kyrgyzstan's sign is in hardly any font yet.
    symbol: code === "KGS" ? code : parts.find((part) => part.type === "currency")?.value ?? code,
    exchangeRate: 1, isBase: true,
  }]
}
