import { organizationCatalog, organizationFeed, type OrderCatalog } from "@/lib/pharmacy-orders/order-catalog"
import { PhoneOrderError } from "@/lib/pharmacy-orders/order-error"

/**
 * The one door of «Merçendayzinq» to the company's catalog: its 1C, or its
 * «Products and services». It is the snapshot the orders already keep — a
 * second reader of 1C would be a second load on it.
 */
export type MerchCatalog = Pick<OrderCatalog, "search" | "find"> & { key: string; from1c: boolean }

/** null — 1C's list is not here now. */
export async function merchCatalog(orgId: string): Promise<MerchCatalog | null> {
  try {
    const [catalog, feed] = await Promise.all([organizationCatalog(orgId), organizationFeed(orgId)])
    return { key: `${catalog.source}:${catalog.scopeKey}`, from1c: feed !== null, search: catalog.search, find: catalog.find }
  } catch (error) {
    if (error instanceof PhoneOrderError) return null
    throw error
  }
}
