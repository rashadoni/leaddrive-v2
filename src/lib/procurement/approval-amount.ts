import { rateOn } from "@/lib/erp/currency-rates-store"
import { CURRENCIES } from "@/lib/erp/currency"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"

/**
 * The sum of an order in the currency the approval bands are written in — the company's own: 9 000 USD is not 9 000 AZN. By the
 * rate of the Central Bank on the day. `null` — no rate is known; the order then takes the strictest band (`approversFor`).
 * Asked before a transaction is opened: the bank may have to be waited for.
 */
export async function approvalAmount(orgId: string, total: number, currency: string, now = new Date()): Promise<number | null> {
  const own = await resolveOrgDefaultCurrency(orgId)
  if (currency === own) return total
  const inManats = async (code: string): Promise<number | null> => {
    if (code === "AZN") return 1
    if (!(CURRENCIES as readonly string[]).includes(code)) return null
    const rate = Number((await rateOn(orgId, code, now.toISOString().slice(0, 10)).catch(() => null))?.rate)
    return rate > 0 ? rate : null
  }
  const [from, to] = await Promise.all([inManats(currency), inManats(own)])
  return from && to ? (total * from) / to : null
}
