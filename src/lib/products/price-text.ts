/**
 * A catalog product's price in words, the same in the catalog table and in the product search of a quote and
 * a deal (owner 2026-12-05: the search showed names only, so a manager could not tell a subscription from a
 * one-time line before picking it): one price, the span of its steps, or «by agreement» — with what it is
 * for («/ kamera ayda»).
 *
 * A price of 0 is written as 0, not «free»: a product priced 0 is far more often a price nobody filled in.
 */
import { catalogOfferOf, tierPriceSpan } from "@/lib/products/offer"

export interface PriceWords {
  onRequest: string
  perMonth: string
  perYear: string
}

/** The price in two parts — the sum, and what it is for and how often («/ kamera ayda»). «By agreement» has no sum. */
export function productPriceParts(
  product: { price: number | string; currency: string; billingPeriod?: unknown; priceMode?: unknown; priceTiers?: unknown; optionalInQuote?: unknown; unit?: unknown },
  words: PriceWords,
  locale: string,
): { amount: string; per: string } {
  const offer = catalogOfferOf(product)
  if (offer.priceMode === "on_request") return { amount: "", per: words.onRequest }
  const money = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 2 })
  const per = `${offer.unit ? `/ ${offer.unit}` : ""}${offer.billingPeriod === "month" ? ` ${words.perMonth}` : offer.billingPeriod === "year" ? ` ${words.perYear}` : ""}`.trim()
  if (offer.priceMode === "tiered" && offer.priceTiers) {
    const span = tierPriceSpan(offer.priceTiers)
    return { amount: `${span.min === span.max ? money(span.min) : `${money(span.min)}–${money(span.max)}`} ${product.currency}`, per }
  }
  const price = Number(product.price)
  return { amount: `${money(Number.isFinite(price) ? price : 0)} ${product.currency}`, per }
}

export function productPriceText(
  product: { price: number | string; currency: string; billingPeriod?: unknown; priceMode?: unknown; priceTiers?: unknown; optionalInQuote?: unknown; unit?: unknown },
  words: PriceWords,
  locale: string,
): string {
  const { amount, per } = productPriceParts(product, words, locale)
  return [amount, per].filter(Boolean).join(" ")
}
