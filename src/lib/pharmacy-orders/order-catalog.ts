import { shownProductName } from "@/lib/voice-agent/pharmacy/shown-product-name"
import { Prisma } from "@prisma/client"

import { readOrgChosenCurrency } from "@/lib/org-default-currency"
import { PhoneOrderError } from "@/lib/pharmacy-orders/order-error"
import { prisma } from "@/lib/prisma"
import { ZeytunAvailableBalances } from "@/lib/voice-agent/pharmacy/zeytun-available-balances"
import { catalogStock, inboundPilotConfigSchema, isLineGrant, orderPrice } from "@/lib/voice-agent/pharmacy/zeytun-inbound-pilot"
import { lineRegistry } from "@/lib/voice-agent/pharmacy/zeytun-line-host"
import { ZeytunSnapshotStore } from "@/lib/voice-agent/pharmacy/zeytun-snapshot-store"

/**
 * What an order's products are picked from. Two kinds: the 1C snapshot the
 * order line keeps for the organization, and — for an organization without 1C,
 * whose agents still take orders (owner, 2026-12-14) — its own «Products and
 * services». An order remembers which one (`catalogSource`, `catalogScopeKey`),
 * so the office picks a replacement from the list the agent picked from.
 */

export type PickedItem = { externalId: string; itemCode: string; name: string; sourceName: string; price: { amount: string; per: string } | null }
/** `stock` — what 1C reports; `orMore` when there is more than it shows. null — not known. */
export type CatalogRow = PickedItem & { stock: { quantity: number; orMore: boolean } | null }

export type OrderCatalog = {
  source: string; scopeKey: string; version: string; observedAt: string; currency: string
  /** A list read on a screen, the closest first. */
  search: (text: string, options?: { typed?: boolean; limit?: number }) => Promise<CatalogRow[]>
  /** The products by id; one the catalog does not have is absent. */
  find: (externalIds: readonly string[]) => Promise<Map<string, CatalogRow>>
}

/* ─── 1C ───────────────────────────────────────────────────────────── */

const CHECK_EVERY_MS = 10 * 60_000
type Snapshot = { version: string; observedAt: string; feed: ZeytunAvailableBalances }
const snapshots = new Map<string, { at: number; value: Promise<Snapshot> }>()

/**
 * The newest snapshot of a 1C catalog. The store is looked at once in ten
 * minutes; the same version is not parsed again (25 MB, seconds of CPU) — it
 * only takes the new time 1C was read at.
 */
async function readSnapshot(source: string, scopeKey: string): Promise<Snapshot> {
  const root = process.env.ZEYTUN_CACHE_DIR ?? ""
  if (!root) throw new PhoneOrderError("catalog_unavailable", 503)
  const key = `${source}:${scopeKey}`
  const known = snapshots.get(key)
  if (known && Date.now() - known.at < CHECK_EVERY_MS) return known.value
  const value = (async (): Promise<Snapshot> => {
    const store = new ZeytunSnapshotStore(root, source, scopeKey)
    const before = await known?.value.catch(() => null)
    if (before) {
      const head = await store.peek()
      if (head?.version === before.version) return { ...before, observedAt: head.observedAt }
    }
    const snapshot = await store.load()
    if (!snapshot) throw new PhoneOrderError("catalog_unavailable", 503)
    return { version: snapshot.version, observedAt: snapshot.context.observedAt, feed: await ZeytunAvailableBalances.build(snapshot.payload, snapshot.context) }
  })()
  snapshots.set(key, { at: Date.now(), value })
  value.catch(() => { if (snapshots.get(key)?.value === value) snapshots.delete(key) })
  return value
}

type FeedItem = { externalId: string; itemCode: string; name: string; nameAz: string | null; priceAsReported?: unknown; baseUnitAsReported?: unknown
  quantityAsReported?: unknown }

async function feedCatalog(source: string, scopeKey: string): Promise<OrderCatalog> {
  const { version, observedAt, feed } = await readSnapshot(source, scopeKey)
  const row = (item: FeedItem): CatalogRow => {
    const stock = catalogStock(item)
    return { externalId: item.externalId, itemCode: item.itemCode, name: shownProductName(item), sourceName: item.name,
      price: orderPrice(item, observedAt), stock: stock ? { quantity: stock.quantity, orMore: "orMore" in stock } : null }
  }
  return {
    source, scopeKey, version, observedAt, currency: "AZN",
    search: async (text, options = {}) => {
      const limit = options.limit ?? 5
      return feed.search(source, { text: text.slice(0, 240) }, undefined, { typed: options.typed, limit }).candidates.slice(0, limit).map(row)
    },
    find: async (externalIds) => new Map(externalIds.flatMap((externalId) => {
      const item = UUID.test(externalId) ? feed.search(source, { externalId }).candidates.find((candidate) => candidate.externalId === externalId) : undefined
      return item ? [[externalId, row(item)] as const] : []
    })),
  }
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/* ─── «Products and services» ─────────────────────────────────────── */

export const CRM_PRODUCTS_SOURCE = "crm_products"

type ProductRow = { id: string; name: string; sku: string | null; unit: string | null; price: number }

/** Goods with a price, in the organization's own currency: an order holds one currency, and nothing here converts. */
async function crmCatalog(orgId: string): Promise<OrderCatalog> {
  const currency = (await readOrgChosenCurrency(orgId)) ?? "AZN"
  const where: Prisma.ProductWhereInput = { organizationId: orgId, isActive: true, priceMode: "fixed", price: { gt: 0 }, currency,
    OR: [{ billingPeriod: null }, { billingPeriod: "once" }] }
  const select = { id: true, name: true, sku: true, unit: true, price: true } as const
  const row = (product: ProductRow): CatalogRow => ({ externalId: product.id, itemCode: product.sku ?? "", name: product.name, sourceName: product.name,
    price: { amount: new Prisma.Decimal(product.price).toDecimalPlaces(4).toString(), per: product.unit?.trim().slice(0, 24) || "ədəd" }, stock: null })
  return {
    source: CRM_PRODUCTS_SOURCE, scopeKey: CRM_PRODUCTS_SOURCE, version: CRM_PRODUCTS_SOURCE, observedAt: new Date().toISOString(), currency,
    search: async (text, options = {}) => {
      const words = text.trim().slice(0, 240).split(/\s+/u).filter(Boolean).slice(0, 6)
      if (!words.length) return []
      const products: ProductRow[] = await prisma.product.findMany({
        where: { ...where, AND: words.map((word) => ({ OR: [{ name: containsWord(word) }, { sku: containsWord(word) }] })) },
        select, orderBy: [{ name: "asc" }, { id: "asc" }], take: options.limit ?? 5,
      })
      return products.map(row)
    },
    find: async (externalIds) => {
      const products: ProductRow[] = externalIds.length ? await prisma.product.findMany({ where: { ...where, id: { in: [...externalIds] } }, select }) : []
      return new Map(products.map((product) => [product.id, row(product)]))
    },
  }
}
/** A typed «_» or «%» is that sign, not «any letter» (Prisma does not escape them for LIKE). */
const containsWord = (word: string) => ({ contains: word.replace(/[\\%_]/gu, (sign) => `\\${sign}`), mode: "insensitive" as const })

/* ─── Which one ────────────────────────────────────────────────────── */

/** The catalog an existing order was taken from, as it is now. */
export async function orderCatalog(orgId: string, source: string, scopeKey: string): Promise<OrderCatalog> {
  return source === CRM_PRODUCTS_SOURCE ? crmCatalog(orgId) : feedCatalog(source, scopeKey)
}

/** The 1C catalog the organization's order line sells from; null — it has no line. */
export async function organizationFeed(orgId: string): Promise<{ source: string; scopeKey: string } | null> {
  const grant = inboundPilotConfigSchema.safeParse(await (await lineRegistry().forOrganization(orgId)).loadConfig().catch(() => null))
  if (!grant.success || !isLineGrant(grant.data) || grant.data.orderOrganizationId !== orgId) return null
  return { source: grant.data.approvedSource.organizationId, scopeKey: grant.data.approvedSource.scopeKey }
}

/** What this organization's agents sell from: its 1C, else its own products. */
export async function organizationCatalog(orgId: string): Promise<OrderCatalog> {
  const feed = await organizationFeed(orgId)
  return feed ? feedCatalog(feed.source, feed.scopeKey) : crmCatalog(orgId)
}
