/**
 * The deal's product lines as the first lines of its quote (owner 2026-12-14: lead → deal → quote without
 * entering anything twice). «Новое КП» on a deal with products made an empty quote, and the same products
 * were picked again on the quote's page.
 *
 * Only for a quote in the deal's own currency: there are no exchange rates. Afterwards the two live apart —
 * the quote is what the customer was offered, changing the deal's products does not rewrite it.
 */
import { MAX_UNIT_LENGTH, tierFor, type BillingPeriod, type PriceTier } from "@/lib/products/offer"

/** A line of `GET /api/v1/deals/[id]/line-items`. */
export interface DealLineForQuote {
  productId: string | null
  name: string
  sku: string | null
  quantity: number
  unitPrice: number | null
  discountPct: number
  billingPeriod: BillingPeriod | null
  unit: string | null
  priceTiers: PriceTier[] | null
}

export interface QuoteLineFromDeal {
  productId: string | null
  productName: string
  sku: string | null
  productType?: "service"
  quantity: number
  unitPrice: number
  lineDiscountPct?: number
  sortOrder: number
  billingPeriod: BillingPeriod
  unit: string | null
  priceOnRequest?: true
  priceTiers?: PriceTier[]
}

export function quoteLinesOfDeal(lines: readonly DealLineForQuote[]): QuoteLineFromDeal[] {
  return lines.map((line, index) => ({
    productId: line.productId,
    productName: line.name.slice(0, 200),
    sku: line.sku?.slice(0, 64) || null,
    // A quote's line counts whole pieces unless it is a service; 2.5 hours of a deal stay 2.5.
    ...(Number.isInteger(line.quantity) ? {} : { productType: "service" as const }),
    quantity: line.quantity,
    unitPrice: line.unitPrice ?? 0,
    ...(line.unitPrice !== null && line.discountPct > 0 ? { lineDiscountPct: line.discountPct } : {}),
    sortOrder: index,
    billingPeriod: line.billingPeriod ?? "once",
    unit: line.unit?.slice(0, MAX_UNIT_LENGTH) || null,
    // Nobody has priced it yet: «by agreement», never a zero the customer reads as free.
    ...(line.unitPrice === null ? { priceOnRequest: true as const } : {}),
    // The steps go along only while they give the deal's price: a price typed by hand would be recounted.
    ...(line.unitPrice !== null && line.priceTiers && tierFor(line.priceTiers, line.quantity).price === line.unitPrice ? { priceTiers: line.priceTiers } : {}),
  }))
}
