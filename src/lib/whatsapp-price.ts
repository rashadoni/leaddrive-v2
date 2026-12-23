/**
 * What Meta charges the company for one delivered WhatsApp template to a number in Azerbaijan.
 *
 * Meta's USD list rates of 2026-10-01, region «Rest of Central & Eastern Europe» (+994). A template is
 * priced by the category META gave it, not by the one it was submitted with. An estimate for a screen:
 * other countries, volume tiers and a changed rate card are not in it, and the bill is Meta's.
 *
 * Pure and client-safe.
 */
export const WHATSAPP_TEMPLATE_USD: Record<string, number> = { MARKETING: 0.086, UTILITY: 0.0212, AUTHENTICATION: 0.0212 }

/** An unknown category is counted as the dearer one: a screen may overstate a cost, not hide it. */
export const templatePriceUsd = (category: string | null | undefined): number =>
  WHATSAPP_TEMPLATE_USD[(category ?? "").toUpperCase()] ?? WHATSAPP_TEMPLATE_USD.MARKETING

/** «$0,086» — the price of one message; «$1,20» — a sum. Azerbaijani and Russian write the comma. */
export function usdText(usd: number, locale: string): string {
  const text = usd > 0 && usd < 0.5 ? usd.toFixed(3) : usd.toFixed(2)
  return `$${locale === "en" ? text : text.replace(".", ",")}`
}
