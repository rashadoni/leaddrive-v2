/**
 * What the finance screens count as money still owed — one rule for «İcmal»
 * and for «Debitor (A/R)» / «Kreditor (A/P)».
 *
 * They used to disagree (owner, 2026-10-26: «İcmal» 608,777 ₼ / 49 invoices,
 * «Debitor» 585,777 ₼ / 48). The overview took every invoice that was not a
 * draft or cancelled and trusted its balance; «Debitor» took the open statuses.
 * The extra invoice was marked «paid» through the status field, which leaves
 * `balanceDue` untouched — and the product's own repair
 * (`/api/v1/invoices/fix-balances`) reads a «paid» invoice without payment
 * rows as paid outside the system. So the status decides, and the balance only
 * says how much of an open item is still due.
 *
 * A balance is owed now, whatever year the document was issued in: the year
 * picker on the overview narrows revenue and expenses, not debts — otherwise
 * every unpaid invoice would drop out of the overview, overdue alert
 * included, on the first of January. Only an explicit date range narrows by
 * issue date, and it does so on every screen alike.
 *
 * And each figure is of one currency (owner 2026-12-14): the three screens used to add manats and dollars into one sum.
 */
export const OPEN_INVOICE_STATUSES = ["sent", "viewed", "partially_paid", "overdue"]
export const OPEN_BILL_STATUSES = ["pending", "partially_paid", "overdue"]

type IssueDateRange = { gte: Date; lte: Date } | undefined

export function openInvoicesWhere(organizationId: string, issueDate?: IssueDateRange) {
  return { organizationId, status: { in: OPEN_INVOICE_STATUSES }, ...(issueDate && { issueDate }) }
}

/** A bill whose payment was refused («İmtina edilib» on «Biz ödəyirik») is owed by nobody's word until it is put right. */
export function openBillsWhere(organizationId: string, issueDate?: IssueDateRange) {
  return { organizationId, status: { in: OPEN_BILL_STATUSES }, refusedAt: null, ...(issueDate && { issueDate }) }
}

/**
 * Payment orders on their way that pay no bill — a salary, a colleague's expense: money the company is to pay, as a bill
 * is (owner 2026-12-27, «Мы платим»). One that pays a bill is that bill.
 */
export const OPEN_ORDER_STATUSES = ["pending_approval", "approved"]
export function openOrdersWhere(organizationId: string, createdAt?: IssueDateRange) {
  return { organizationId, status: { in: OPEN_ORDER_STATUSES }, billId: null, ...(createdAt && { createdAt }) }
}

const DAY_MS = 86_400_000

/**
 * Whole days past the due day, 0 when it is still in time. `today` is the organization's own day
 * (lib/finance/today): the due day itself is in time, the same as in the morning lists (lib/finance/due-notices).
 * No due date — never late.
 */
export function daysOverdue(dueDate: Date | string | null | undefined, today: Date): number {
  if (dueDate == null) return 0
  const due = new Date(dueDate)
  const dueDay = Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate())
  return Math.max(0, Math.round((today.getTime() - dueDay) / DAY_MS))
}

export interface OpenItem { balance: number; dueDate: Date | null }

/** What is owed in ONE currency: the whole, the late part, and how late. The buckets add up to the whole. */
export function debtOf(items: readonly OpenItem[], today: Date) {
  const aging = ["Current", "1-30 days", "31-60 days", "61-90 days", "90+"].map((label) => ({ label, amount: 0, count: 0 }))
  let total = 0
  let overdueTotal = 0
  let overdueCount = 0
  for (const { balance, dueDate } of items) {
    const late = daysOverdue(dueDate, today)
    const bucket = aging[late === 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : late <= 90 ? 3 : 4]
    bucket.amount += balance
    bucket.count += 1
    total += balance
    if (late > 0 && balance > 0) {
      overdueTotal += balance
      overdueCount += 1
    }
  }
  for (const bucket of aging) bucket.amount = cents(bucket.amount)
  return { total: cents(total), overdueTotal: cents(overdueTotal), overdueCount, aging }
}

/** Sums of many rows, to the cent: the registry's column is a Float. */
export const cents = (value: number): number => Math.round(value * 100) / 100

export const codeOf = (row: { currency: string | null }, own: string): string => (row.currency || own).toUpperCase()

/**
 * The currencies the rows are in, the organization's own first when there is anything in it. Never empty: with no rows
 * at all a screen shows its zeros in the organization's own. Amounts are never added across currencies: there are no
 * exchange rates (lib/deal-money).
 */
export function currenciesOf(rows: readonly { currency: string | null }[], own: string): string[] {
  const count = new Map<string, number>()
  for (const row of rows) count.set(codeOf(row, own), (count.get(codeOf(row, own)) ?? 0) + 1)
  if (count.size === 0) return [own]
  return [...count].sort((a, b) => Number(b[0] === own) - Number(a[0] === own) || b[1] - a[1] || a[0].localeCompare(b[0])).map(([code]) => code)
}

/** The currency a screen asked for, when there is one like it; else the first. */
export function chooseCurrency(asked: string | null, currencies: readonly string[]): string {
  return currencies.find((code) => code === asked?.toUpperCase()) ?? currencies[0]
}
