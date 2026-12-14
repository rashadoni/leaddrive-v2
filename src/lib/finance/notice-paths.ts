/**
 * Where a finance notice opens. A bill and a payment order have no page of their own: each opens the tab of «Finance»
 * it is worked on in. `finance` is the notice about coming deadlines, where bills and invoices stand together.
 */
export const FINANCE_NOTICE_PATHS = {
  bill: "/finance?tab=payables",
  payment_order: "/finance?tab=payments",
  finance: "/finance?tab=payments",
} as const

export type FinanceNoticeEntity = keyof typeof FINANCE_NOTICE_PATHS
