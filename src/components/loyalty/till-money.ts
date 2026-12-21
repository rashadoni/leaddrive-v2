/**
 * Money at the till as the cashier reads it: «48,50 ₼» in az/ru, «48.50 ₼» in en —
 * two decimals, the currency's sign after the number.
 */
import { getCurrencySymbol } from "@/lib/currency"
import { loyaltyNumber } from "@/components/loyalty/loyalty-number"

export function tillMoney(amount: number, currency: string, locale: string): string {
  const number = loyaltyNumber(amount, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${number} ${getCurrencySymbol(currency)}`
}

/** «0.01» → «0,01» in az/ru: a rate is a number the cashier reads. */
export function tillRate(pointValue: string, locale: string): string {
  const value = Number(pointValue)
  return loyaltyNumber(value, locale, { minimumFractionDigits: 2, maximumFractionDigits: 4 })
}
