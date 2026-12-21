/**
 * The colour of a quote's status badge, the same on the quotes list and on a deal: draft is neutral,
 * sent / viewed are in flight, accepted is green, rejected red, expired grey.
 */
export type QuoteStatus = "draft" | "sent" | "viewed" | "accepted" | "rejected" | "expired"

export const QUOTE_STATUS_TINT: Record<QuoteStatus, string> = {
  draft: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  sent: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
  viewed: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-300",
  accepted: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300",
  rejected: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300",
  expired: "bg-zinc-200 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-500",
}

/** In the CRM's language, as the quote page writes it — not the browser's («2,442.60» beside «2 442,60»). */
export function quoteMoney(amount: string | number, currency: string, locale: string): string {
  const n = Number(amount)
  if (!Number.isFinite(n)) return `${amount} ${currency}`
  return `${n.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`
}
