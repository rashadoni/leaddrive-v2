/**
 * A number on the loyalty screens. Chrome ships without Azerbaijani number data: `toLocaleString("az")` — and a bare
 * `toLocaleString()` in an English browser — printed «1,200» and «152.40» to an Azerbaijani reader (found filming
 * the loyalty guides, 2026-12-07). Azerbaijani is written as Russian is, as everywhere in the CRM: «1 200», «152,40».
 *
 * Pure: safe for client and server code.
 */
export function loyaltyNumber(value: number, locale: string, options?: Intl.NumberFormatOptions): string {
  return value.toLocaleString(locale.toLowerCase().startsWith("az") ? "ru" : locale, options)
}
