import { normalizeTaxRate } from "@/lib/validation/numeric"

/** The rate of an invoice in per cent, for the screen: rows keep both 0.18 and an older 18. */
export function vatPercent(rate: unknown): number {
  return Math.round(normalizeTaxRate(Number(rate) || 0) * 10_000) / 100
}
