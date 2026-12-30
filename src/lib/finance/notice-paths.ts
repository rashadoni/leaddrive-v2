/**
 * Where a finance notice opens. A bill and a payment order have a page on «Biz ödəyirik» (src/lib/finance/pay); a notice
 * about several of them opens its list. `finance` is the notice about coming deadlines, where bills and invoices stand
 * together.
 */
export const FINANCE_NOTICE_PATHS = {
  bill: "/finance/pay",
  payment_order: "/finance/pay",
  finance: "/finance/pay",
  /** Monday's letter about the money ahead (src/lib/finance/forecast/letter-run.ts). */
  cash_forecast: "/finance/forecast",
  /** An envelope of «Ayrılmış pul» that will not be full by its day (src/lib/finance/envelopes/notice.ts). */
  fund: "/finance/funds",
  /** New invoices from the tax portal (src/lib/finance/e-qaime-auto). */
  e_qaime: "/finance/e-qaime",
} as const

export type FinanceNoticeEntity = keyof typeof FINANCE_NOTICE_PATHS

const PAGE: Partial<Record<FinanceNoticeEntity, string>> = { bill: "bill", payment_order: "order" }

/** null — not a finance notice. */
export function financeNoticePath(entityType: string | null | undefined, entityId?: string | null): string | null {
  if (!entityType || !Object.hasOwn(FINANCE_NOTICE_PATHS, entityType)) return null
  const page = PAGE[entityType as FinanceNoticeEntity]
  if (entityType === "fund" && entityId) return `${FINANCE_NOTICE_PATHS.fund}/${encodeURIComponent(entityId)}`
  return page && entityId ? `/finance/pay/${page}-${encodeURIComponent(entityId)}` : FINANCE_NOTICE_PATHS[entityType as FinanceNoticeEntity]
}
