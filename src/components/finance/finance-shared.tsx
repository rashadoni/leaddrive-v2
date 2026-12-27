"use client"

import { getCurrencySymbol } from "@/lib/currency"

/** Whole sums without qəpik, the rest with both digits: a debt of 0.40 used to read «0 ₼», a 2.50 bank fee «−3». */
export function fmt(n: number): string {
  const whole = Math.round(n * 100) % 100 === 0
  return n.toLocaleString(undefined, whole ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** «1 500 ₼» — the sign of the figure's own currency, never the organization's over somebody else's money. */
export function money(amount: number, currency: string): string {
  return `${fmt(amount)} ${getCurrencySymbol(currency)}`
}
