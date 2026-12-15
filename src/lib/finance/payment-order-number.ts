/**
 * The number a payment order is written with. Until 2026-12-15 every company's orders were «ПП-001» — the Russian
 * «платёжное поручение» — an Azerbaijani or English one too. The prefix is the organization's language now
 * («ÖT» — ödəniş tapşırığı, «PO» — payment order); a company with no language set keeps «ПП», as everything
 * unnamed in the app is Russian. The count goes on from the highest number whatever the prefix before it.
 */
const PREFIX: Record<string, string> = { az: "ÖT", ru: "ПП", en: "PO" }

export function orderPrefix(settings: unknown): string {
  const language = (settings as { language?: unknown } | null)?.language
  return (typeof language === "string" && PREFIX[language]) || PREFIX.ru
}

/** The trailing number of an order's number, whatever its prefix: «ПП-012» and «ÖT-012» are both 12. */
export function orderSequence(orderNumber: string): number | null {
  const match = /(\d+)\s*$/.exec(orderNumber)
  return match ? Number(match[1]) : null
}

export function orderNumberOf(prefix: string, sequence: number): string {
  return `${prefix}-${String(sequence).padStart(3, "0")}`
}

/** The number the next order gets: one past the highest yet. */
export function nextOrderNumber(prefix: string, numbers: string[]): string {
  const highest = numbers.reduce((top, number) => Math.max(top, orderSequence(number) ?? 0), 0)
  return orderNumberOf(prefix, highest + 1)
}
