/**
 * How a catalog product is sold (owner 2026-12-05, mockup «Продукты и КП с подпиской» — «Давай»).
 *
 * Until this day a product was a name and one price. A camera-analytics offer could not be written
 * down: a subscription per camera per month, a one-time setup per branch and an optional 1C
 * integration «by agreement» all went into one sum, and the form asked «Category» and «Type (Other)»
 * instead of the only question that matters to a quote — how the customer pays.
 *
 * A product now says three things:
 *   - `billingPeriod` — once / every month / every year. `null` is a product saved before this
 *     question existed: it keeps working as a one-time line and the catalog marks it «not chosen».
 *   - `unit` — what one price is for («kamera», «filial»): the quote asks «how many» in this word.
 *   - `priceMode` — one price, a price that depends on the quantity, or «by agreement».
 *
 * A price that depends on the quantity is a list of steps «from N — price». The WHOLE quantity goes
 * at the price of the step it reached (8 cameras with steps 1→25, 6→20 cost 8 × 20), not each range
 * at its own price: that is what a customer can check in their head.
 *
 * Pure: the routes, the product form, the quote screen and the quote PDF all read these functions.
 */

export const BILLING_PERIODS = ["once", "month", "year"] as const
export type BillingPeriod = (typeof BILLING_PERIODS)[number]

export const PRICE_MODES = ["fixed", "tiered", "on_request"] as const
export type PriceMode = (typeof PRICE_MODES)[number]

export interface PriceTier {
  /** The smallest quantity this price applies to. The first step starts at 1. */
  from: number
  price: number
}

export const MAX_PRICE_TIERS = 8
export const MAX_TIER_FROM = 1_000_000
export const MAX_UNIT_LENGTH = 20

export function isBillingPeriod(value: unknown): value is BillingPeriod {
  return typeof value === "string" && (BILLING_PERIODS as readonly string[]).includes(value)
}

export function isPriceMode(value: unknown): value is PriceMode {
  return typeof value === "string" && (PRICE_MODES as readonly string[]).includes(value)
}

/** A line saved before the question existed is paid once — what it always meant. */
export function billingPeriodOf(value: unknown): BillingPeriod {
  return isBillingPeriod(value) ? value : "once"
}

export type PriceTiersProblem = "TIERS_EMPTY" | "TIERS_TOO_MANY" | "TIER_INVALID" | "TIER_FIRST_FROM" | "TIER_FROM_REPEATED"

/** Why a list of steps cannot be saved, or `null` when it can. */
export function priceTiersProblem(tiers: readonly PriceTier[], maxPrice: number): PriceTiersProblem | null {
  if (tiers.length === 0) return "TIERS_EMPTY"
  if (tiers.length > MAX_PRICE_TIERS) return "TIERS_TOO_MANY"
  const seen = new Set<number>()
  for (const tier of tiers) {
    if (!Number.isInteger(tier.from) || tier.from < 1 || tier.from > MAX_TIER_FROM) return "TIER_INVALID"
    if (!Number.isFinite(tier.price) || tier.price < 0 || tier.price > maxPrice) return "TIER_INVALID"
    if (seen.has(tier.from)) return "TIER_FROM_REPEATED"
    seen.add(tier.from)
  }
  if (!seen.has(1)) return "TIER_FIRST_FROM"
  return null
}

/** Steps in the order they are read: from the smallest quantity up. */
export function sortedTiers(tiers: readonly PriceTier[]): PriceTier[] {
  return [...tiers].sort((a, b) => a.from - b.from)
}

/**
 * Steps as they came out of a JSON column or a request body — or `null` when there are none that
 * can be priced by. Tolerant on purpose: a quote line carries a copy of the product's steps, and a
 * damaged copy must read as «no steps» (the line keeps its saved price), not throw in a PDF.
 */
export function readPriceTiers(value: unknown): PriceTier[] | null {
  if (!Array.isArray(value)) return null
  const tiers: PriceTier[] = []
  for (const row of value) {
    if (!row || typeof row !== "object") return null
    const from = Number((row as Record<string, unknown>).from)
    const price = Number((row as Record<string, unknown>).price)
    if (!Number.isInteger(from) || from < 1 || !Number.isFinite(price) || price < 0) return null
    tiers.push({ from, price })
  }
  if (tiers.length === 0 || tiers.length > MAX_PRICE_TIERS) return null
  const sorted = sortedTiers(tiers)
  if (sorted[0].from !== 1) return null
  for (let i = 1; i < sorted.length; i += 1) if (sorted[i].from === sorted[i - 1].from) return null
  return sorted
}

/** The step a quantity reached. Below the first step (a fraction of one) it is still the first. */
export function tierFor(tiers: readonly PriceTier[], quantity: number): PriceTier {
  const sorted = sortedTiers(tiers)
  let reached = sorted[0]
  for (const tier of sorted) if (tier.from <= quantity) reached = tier
  return reached
}

/** The nearest step above this quantity that is cheaper — «13 more and the price becomes 15». */
export function nextCheaperTier(tiers: readonly PriceTier[], quantity: number): PriceTier | null {
  const current = tierFor(tiers, quantity)
  return sortedTiers(tiers).find((tier) => tier.from > quantity && tier.price < current.price) ?? null
}

export interface TierRange {
  from: number
  /** The last quantity of the step; `null` for the open last step («from 21»). */
  to: number | null
  price: number
}

/** Steps as ranges for a price scale: 1–5, 6–20, from 21. */
export function tierRanges(tiers: readonly PriceTier[]): TierRange[] {
  const sorted = sortedTiers(tiers)
  return sorted.map((tier, index) => ({
    from: tier.from,
    to: index + 1 < sorted.length ? sorted[index + 1].from - 1 : null,
    price: tier.price,
  }))
}

/** The cheapest and the dearest step — «15–25 per camera». */
export function tierPriceSpan(tiers: readonly PriceTier[]): { min: number; max: number } {
  const prices = tiers.map((tier) => tier.price)
  return { min: Math.min(...prices), max: Math.max(...prices) }
}

/**
 * The one number the rest of the CRM reads as «the product's price» (deal lines, the contract
 * protocol's catalog, the storefront): the price of one unit. By agreement — nothing to read, 0.
 */
export function listPriceOf(input: { priceMode: PriceMode; price: number; priceTiers: readonly PriceTier[] | null }): number {
  if (input.priceMode === "on_request") return 0
  if (input.priceMode === "tiered" && input.priceTiers && input.priceTiers.length > 0) return tierFor(input.priceTiers, 1).price
  return input.price
}

/**
 * `productType` is the older field the quote's quantity rule still reads (only `service` may be a
 * fraction — 2.5 hours). The form no longer asks it: a subscription is a subscription, everything
 * paid once may be counted in parts.
 */
export function lineTypeForBilling(period: BillingPeriod | null): "subscription" | "service" {
  return period === "month" || period === "year" ? "subscription" : "service"
}

export interface CatalogOffer {
  billingPeriod: BillingPeriod | null
  priceMode: PriceMode
  priceTiers: PriceTier[] | null
  optionalInQuote: boolean
  unit: string | null
}

/** What a catalog row says about selling, read tolerantly (older rows have none of it). */
export function catalogOfferOf(product: {
  billingPeriod?: unknown
  priceMode?: unknown
  priceTiers?: unknown
  optionalInQuote?: unknown
  unit?: unknown
}): CatalogOffer {
  const priceTiers = readPriceTiers(product.priceTiers)
  const priceMode = isPriceMode(product.priceMode) ? product.priceMode : "fixed"
  return {
    billingPeriod: isBillingPeriod(product.billingPeriod) ? product.billingPeriod : null,
    // Steps that cannot be read leave one price: a tiered product without steps has nothing to step by.
    priceMode: priceMode === "tiered" && !priceTiers ? "fixed" : priceMode,
    priceTiers: priceMode === "tiered" ? priceTiers : null,
    optionalInQuote: product.optionalInQuote === true,
    unit: typeof product.unit === "string" && product.unit.trim() ? product.unit.trim() : null,
  }
}
