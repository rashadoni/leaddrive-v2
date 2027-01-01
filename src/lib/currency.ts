// Currency-only client boundary. Keep this module free of authorization,
// tenant and internal role constants: public auth pages import `cn` through
// `utils.ts`, and bundlers may retain any static dependency of that module.
export const DEFAULT_CURRENCY = process.env.NEXT_PUBLIC_DEFAULT_CURRENCY || "USD"

export const CURRENCY_SYMBOLS: Record<string, string> = {
  AZN: "₼", USD: "$", EUR: "€", GBP: "£", RUB: "₽", PLN: "zł",
  TRY: "₺", JPY: "¥", CNY: "¥", CHF: "Fr", SEK: "kr", NOK: "kr",
  CAD: "CA$", AUD: "A$", INR: "₹", BRL: "R$", KRW: "₩",
  GEL: "₾", KZT: "₸", UAH: "₴", ILS: "₪",
}

/**
 * The signed-in organisation's currency, in the browser only.
 *
 * `DEFAULT_CURRENCY` is inlined at build time and the deploy build never sets it,
 * so every screen that showed an amount without naming its currency showed it in
 * dollars — leads, forecast, quotas, pricing — for organisations that work in
 * manats (owner, 2026-12-15: «лучше чтоб была национальная валюта»). The server
 * reads the organisation's currency with the document (`OrgCurrencySeed`) and it
 * is remembered here before the pages render.
 *
 * Never on the server: one process renders documents for every organisation.
 */
let orgCurrency: string | null = null

export function rememberOrgCurrency(code: string | null | undefined): void {
  if (typeof window === "undefined") return
  orgCurrency = typeof code === "string" && /^[A-Z]{3}$/.test(code) ? code : null
}

/** The currency an amount is in when its record names none: the organisation's, else the deployment's. */
export function defaultCurrencyCode(): string {
  return (typeof window !== "undefined" && orgCurrency) || DEFAULT_CURRENCY
}

export function getCurrencySymbol(code?: string): string {
  const shown = code || defaultCurrencyCode()
  return CURRENCY_SYMBOLS[shown] || shown
}

export const INITIAL_CURRENCIES = [
  { code: "USD", name: "US Dollar", symbol: "$", exchangeRate: 1, isBase: true },
  { code: "EUR", name: "Euro", symbol: "€", exchangeRate: 0.92 },
  { code: "GBP", name: "British Pound", symbol: "£", exchangeRate: 0.79 },
] as const
