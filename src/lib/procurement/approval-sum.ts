/**
 * The sum of an order in the currency of the limits (2026-12-29: 900 $ passed the limit of 1 000 ₼ as «900»). The rate is the
 * one of the day, the same that «Mühasibat uçotu» keeps: the Central Bank's, or the one written by hand.
 */
import { rateOn } from "@/lib/erp/currency-rates-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { readOrgChosenCurrency } from "@/lib/org-default-currency"

/** What the limits are counted in: the organization's own currency; one that named none buys in manats, as its orders begin. */
export const limitCurrency = async (orgId: string): Promise<string> => (await readOrgChosenCurrency(orgId)) ?? "AZN"

/**
 * How many units of the limits' currency one unit of the order's is worth today; null — nobody knows the rate. Asked before
 * the order is locked: a bank is never waited for inside a transaction.
 */
export async function limitRate(orgId: string, currency: string, limit: string): Promise<number | null> {
  if (currency === limit) return 1
  const today = (await organizationNow(orgId)).slice(0, 10)
  const manats = async (one: string): Promise<number | null> => (one === "AZN" ? 1 : Number((await rateOn(orgId, one, today).catch(() => null))?.rate) || null)
  const [own, theirs] = [await manats(currency), await manats(limit)]
  return own && theirs ? own / theirs : null
}

/** In the limits' currency, to the hundredth; null when the rate is not known — such an order takes the strictest step. */
export const inLimitCurrency = (total: number, rate: number | null): number | null => (rate === null ? null : Math.round(total * rate * 100) / 100)
