/**
 * S6 CPQ — type contracts shared by routes + state machine + tests.
 *
 * Single source of truth for the Quote state taxonomy. The Prisma
 * migration `20260529100000_add_cpq_quote_lineitem` carries a SQL
 * CHECK constraint mirroring `QUOTE_STATUSES` exactly — if one
 * changes, the other MUST be migrated in lock-step.
 */

/** Valid `Quote.status` values. Mirror the SQL CHECK constraint. */
export const QUOTE_STATUSES = [
  "draft",
  "sent",
  "viewed",
  "accepted",
  "rejected",
  "expired",
] as const

export type QuoteStatus = (typeof QUOTE_STATUSES)[number]

/**
 * Allowed transitions per current state. The state machine is pure;
 * the route layer stamps the corresponding `*At` timestamp + (for
 * `rejected`) encrypts the optional `rejectedReason` via bound-AAD.
 *
 * Lifecycle:
 *   draft → sent (sales rep sends to customer)
 *         → accepted / rejected (the customer answered a quote handed over
 *           in person or sent outside the CRM — owner 2026-12-05: accepting
 *           took three clicks, «sent» → «viewed» → «accepted»)
 *         → expired (validUntil passed before send — admin housekeeping)
 *   sent → viewed (the customer opened the quote by its link, `/q/<token>`;
 *          a pixel pasted into a letter before 2026-12-06 still counts)
 *        → accepted / rejected (the customer answered — opened or not)
 *        → expired (validUntil passed after send, before view)
 *   viewed → accepted (customer signs)
 *          → rejected (customer declines)
 *          → expired (validUntil passed after view, no decision)
 *
 * Terminal states: `accepted`, `rejected`, `expired`. No transition
 * back to `draft` — to revise, create a new quote with bumped version
 * sharing the same quoteNumber (slice-3 "Revise quote" UX).
 */
export const QUOTE_TRANSITIONS: Record<QuoteStatus, readonly QuoteStatus[]> = {
  draft: ["sent", "accepted", "rejected", "expired"],
  sent: ["viewed", "accepted", "rejected", "expired"],
  viewed: ["accepted", "rejected", "expired"],
  accepted: [],
  rejected: [],
  expired: [],
}

export interface TransitionResult {
  ok: boolean
  error?: string
}
