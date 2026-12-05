/**
 * What the two product routes accept about selling, and what they write (POST /api/v1/products and
 * PUT /api/v1/products/[id]). The rules of the fields themselves — src/lib/products/offer.ts.
 *
 * The request does not decide what the product's own data decides:
 *   - a product priced by quantity has `price` = the price of its first step, whatever `price` the
 *     request carried: deal lines, the contract protocol and every older reader take `price` as
 *     «one unit», and two different «one unit» prices on one product is how a quote and a deal
 *     start to disagree;
 *   - a product «by agreement» has no price and no steps, and always goes into a quote as an option
 *     (a quote line without a price cannot stand in a total — CHECK of the line's table);
 *   - the older `productType` follows «how it is paid» unless the request names it itself (a tab
 *     opened before this form still sends the old select).
 */
import { z } from "zod"
import { MAX_PRODUCT_PRICE } from "@/lib/products/pricing"
import {
  BILLING_PERIODS,
  MAX_PRICE_TIERS,
  PRICE_MODES,
  isPriceMode,
  lineTypeForBilling,
  priceTiersProblem,
  readPriceTiers,
  sortedTiers,
  type BillingPeriod,
  type PriceMode,
  type PriceTier,
  type PriceTiersProblem,
} from "@/lib/products/offer"

/** The same four fields on create and on update. */
export const productOfferShape = {
  billingPeriod: z.enum(BILLING_PERIODS).nullable().optional(),
  priceMode: z.enum(PRICE_MODES).optional(),
  priceTiers: z.array(z.object({ from: z.number(), price: z.number() })).max(MAX_PRICE_TIERS).nullable().optional(),
  optionalInQuote: z.boolean().optional(),
}

export interface OfferWriteInput {
  price?: number
  productType?: string
  billingPeriod?: BillingPeriod | null
  priceMode?: PriceMode
  priceTiers?: PriceTier[] | null
  optionalInQuote?: boolean
}

/** The fields this module may overwrite; a key that is absent is left as the request had it. */
export interface OfferWriteData {
  price?: number
  productType?: "subscription" | "service"
  priceMode?: PriceMode
  priceTiers?: PriceTier[] | null
  optionalInQuote?: boolean
}

export type OfferWrite = { ok: true; data: OfferWriteData } | { ok: false; code: PriceTiersProblem }

/** True when the request changes something the price depends on — an update then has to read the row. */
export function touchesPrice(input: OfferWriteInput): boolean {
  return input.price !== undefined || input.priceMode !== undefined || input.priceTiers !== undefined
}

/**
 * `stored` — the row as it is now (an update), `null` on create. An update that sends only a part
 * (the steps without the mode, the price without the mode) is judged against the stored mode.
 */
export function resolveOfferWrite(input: OfferWriteInput, stored: { priceMode?: unknown; priceTiers?: unknown } | null): OfferWrite {
  const data: OfferWriteData = {}
  if (input.billingPeriod && input.productType === undefined) data.productType = lineTypeForBilling(input.billingPeriod)
  if (!touchesPrice(input)) return { ok: true, data }

  const mode: PriceMode = input.priceMode ?? (stored && isPriceMode(stored.priceMode) ? stored.priceMode : "fixed")
  if (mode === "on_request") {
    return { ok: true, data: { ...data, priceMode: mode, price: 0, priceTiers: null, optionalInQuote: true } }
  }
  if (mode === "tiered") {
    const tiers = input.priceTiers !== undefined ? input.priceTiers : readPriceTiers(stored?.priceTiers)
    if (!tiers) return { ok: false, code: "TIERS_EMPTY" }
    const problem = priceTiersProblem(tiers, MAX_PRODUCT_PRICE)
    if (problem) return { ok: false, code: problem }
    const sorted = sortedTiers(tiers)
    return { ok: true, data: { ...data, priceMode: mode, priceTiers: sorted, price: sorted[0].price } }
  }
  return { ok: true, data: { ...data, priceMode: "fixed", priceTiers: null } }
}
