import { rateOn } from "@/lib/erp/currency-rates-store"
import { CURRENCIES } from "@/lib/erp/currency"
import { organizationNow } from "@/lib/erp/organization-clock"
import { readOrgChosenCurrency } from "@/lib/org-default-currency"

/** What the limits are written in: the company's own currency; one that named none buys in manats — that is what its orders begin in. */
export const limitCurrency = async (orgId: string): Promise<string> => (await readOrgChosenCurrency(orgId)) ?? "AZN"

/** To the hundredth, or 588.24 $ at 1.70 would stay a hair under 1 000. */
export const hundredths = (sum: number): number => Math.round(sum * 100) / 100

/**
 * The sum of an order in the currency the approval bands are written in — the company's own: 9 000 USD is not 9 000 AZN. By the
 * rate of the Central Bank on the day. `null` — no rate is known; the order then takes the strictest band (`approversFor`).
 * Asked before a transaction is opened: the bank may have to be waited for.
 */
export async function approvalAmount(orgId: string, total: number, currency: string, now = new Date()): Promise<number | null> {
  const own = await limitCurrency(orgId)
  if (currency === own) return total
  // The day of the company: from midnight to four in Baku it is still yesterday in UTC, and a rate written today would not count.
  const today = (await organizationNow(orgId, now)).slice(0, 10)
  const inManats = async (code: string): Promise<number | null> => {
    if (code === "AZN") return 1
    if (!(CURRENCIES as readonly string[]).includes(code)) return null
    const rate = Number((await rateOn(orgId, code, today).catch(() => null))?.rate)
    return rate > 0 ? rate : null
  }
  const [from, to] = await Promise.all([inManats(currency), inManats(own)])
  return from && to ? hundredths((total * from) / to) : null
}
