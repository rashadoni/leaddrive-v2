/**
 * Every figure of «Finance → Overview» and of its Excel file, from one place (owner 2026-12-14: «Да, начни» to the list
 * of what the screen counted wrongly).
 *
 * Until that day: the month of money was the month of its invoice; a month with nothing received showed the sales
 * forecast as if it had come in; manats and dollars were one sum; and «cash balance» read a table nothing had written
 * since the budgeting module was removed, so it was 0 for every company and any fund was «covered at 0%».
 *
 * - **Received / paid out is money by the day it moved**: the payments recorded on invoices and bills, and the payment
 *   orders carried out without a bill. A refunded invoice's payments went back and are not here.
 * - **An invoice or a bill marked «paid» with no payment recorded** (17 of the 25 paid ones on production) is money too,
 *   but nobody knows its day. It stands on the document's own date, and the figures say how much of it there is.
 * - **One currency at a time**: there are no exchange rates.
 * - **The forecast is a plan beside the money, never instead of it.** It is kept in the organization's own currency.
 * - There is no cash balance: CRM knows no opening balance and reads no bank statement. Do not bring it back before
 *   one of the two exists.
 */
import { cents, codeOf, currenciesOf, debtOf, type OpenItem } from "@/lib/finance/open-items"

export interface Movement {
  /** The day the money moved — for `undated`, the day of the document it is known from. */
  on: Date
  amount: number
  currency: string | null
  undated?: boolean
  /** What it was paid for: a bill's category, else whom it was paid to. */
  category?: string | null
}

export interface OverviewRecords {
  received: Movement[]
  paid: Movement[]
  receivables: Array<OpenItem & { currency: string | null }>
  payables: Array<OpenItem & { currency: string | null }>
  forecast: Array<{ month: number; amount: number }>
}

export interface OverviewPeriod { year: number; startMonth: number; endMonth: number }

const sum = (rows: readonly { amount: number }[]): number => cents(rows.reduce((total, row) => total + row.amount, 0))

function undatedOf(rows: readonly Movement[]) {
  const undated = rows.filter((row) => row.undated)
  return { amount: sum(undated), count: undated.length }
}

export function buildOverview(records: OverviewRecords, { year, startMonth, endMonth }: OverviewPeriod, own: string, today: Date) {
  const planned = records.forecast.filter((row) => row.amount > 0).map(() => ({ currency: own }))
  const currencies = currenciesOf([...records.received, ...records.paid, ...records.receivables, ...records.payables, ...planned], own)

  const figures = currencies.map((currency) => {
    const inCurrency = <T extends { currency: string | null }>(rows: readonly T[]): T[] => rows.filter((row) => codeOf(row, own) === currency)
    const received = inCurrency(records.received)
    const paid = inCurrency(records.paid)
    const forecast = currency === own ? records.forecast : []
    const ofMonth = (rows: readonly Movement[], month: number) => sum(rows.filter((row) => row.on.getUTCMonth() + 1 === month))

    const months = []
    for (let month = startMonth; month <= endMonth; month++) {
      const receivedThen = ofMonth(received, month)
      const paidThen = ofMonth(paid, month)
      months.push({
        year, month, received: receivedThen, paid: paidThen, net: cents(receivedThen - paidThen),
        plan: sum(forecast.filter((row) => row.month === month)) || null,
      })
    }

    const categories = new Map<string | null, number>()
    for (const row of paid) categories.set(row.category || null, (categories.get(row.category || null) ?? 0) + row.amount)

    const receivedTotal = sum(received)
    const paidTotal = sum(paid)
    return {
      currency,
      received: receivedTotal,
      paid: paidTotal,
      net: cents(receivedTotal - paidTotal),
      plan: sum(forecast) || null,
      undated: { received: undatedOf(received), paid: undatedOf(paid) },
      months,
      categories: [...categories].map(([category, amount]) => ({ category, amount: cents(amount) })).sort((a, b) => b.amount - a.amount),
      receivables: debtOf(inCurrency(records.receivables), today),
      payables: debtOf(inCurrency(records.payables), today),
    }
  })
  return { currencies, figures }
}

export type FinanceOverview = ReturnType<typeof buildOverview>
export type OverviewFigures = FinanceOverview["figures"][number]
