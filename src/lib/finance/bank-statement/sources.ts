/** What the payment registry calls a statement line's own row (category `bank:<what>`). No database here: the overview reads it too. */
export const BANK_LINE_SOURCE = "bank_line"
export const OTHER_CATEGORIES = ["fee", "salary", "tax", "transfer", "refund", "income", "expense"] as const
export type OtherCategory = (typeof OTHER_CATEGORIES)[number]
