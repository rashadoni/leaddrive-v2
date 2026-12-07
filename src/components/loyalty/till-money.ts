/**
 * Money at the till as the cashier reads it: «48,50 ₼» in az/ru, «48.50 ₼» in en —
 * two decimals, the currency's sign after the number.
 */
import { getCurrencySymbol } from "@/lib/currency"

export function tillMoney(amount: number, currency: string, locale: string): string {
  const number = amount.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${number} ${getCurrencySymbol(currency)}`
}

/** «0.01» → «0,01» in az/ru: a rate is a number the cashier reads. */
export function tillRate(pointValue: string, locale: string): string {
  const value = Number(pointValue)
  return value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 4 })
}
