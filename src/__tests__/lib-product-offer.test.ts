import { describe, expect, it } from "vitest"
import {
  billingPeriodOf,
  catalogOfferOf,
  lineTypeForBilling,
  listPriceOf,
  nextCheaperTier,
  priceTiersProblem,
  readPriceTiers,
  tierFor,
  tierPriceSpan,
  tierRanges,
} from "@/lib/products/offer"
import { resolveOfferWrite, touchesPrice } from "@/lib/products/offer-input"
import { MAX_PRODUCT_PRICE } from "@/lib/products/pricing"

// The owner's own offer: a camera costs less the more cameras there are.
const CAMERA = [
  { from: 1, price: 25 },
  { from: 6, price: 20 },
  { from: 21, price: 15 },
]

describe("a price that depends on the quantity", () => {
  it("prices the whole quantity at the step it reached", () => {
    expect(tierFor(CAMERA, 1).price).toBe(25)
    expect(tierFor(CAMERA, 5).price).toBe(25)
    expect(tierFor(CAMERA, 6).price).toBe(20)
    expect(tierFor(CAMERA, 8).price).toBe(20)
    expect(tierFor(CAMERA, 20).price).toBe(20)
    expect(tierFor(CAMERA, 21).price).toBe(15)
    expect(tierFor(CAMERA, 500).price).toBe(15)
  })

  it("reads the steps whatever order they were saved in", () => {
    const shuffled = [CAMERA[2], CAMERA[0], CAMERA[1]]
    expect(tierFor(shuffled, 8).price).toBe(20)
    expect(readPriceTiers(shuffled)).toEqual(CAMERA)
  })

  it("says how many more make it cheaper — and nothing when it cannot get cheaper", () => {
    expect(nextCheaperTier(CAMERA, 8)).toEqual({ from: 21, price: 15 })
    expect(nextCheaperTier(CAMERA, 3)).toEqual({ from: 6, price: 20 })
    expect(nextCheaperTier(CAMERA, 21)).toBeNull()
    // A step that costs more is not an offer to buy more.
    expect(nextCheaperTier([{ from: 1, price: 10 }, { from: 5, price: 12 }], 2)).toBeNull()
  })

  it("prints the steps as ranges and as a span", () => {
    expect(tierRanges(CAMERA)).toEqual([
      { from: 1, to: 5, price: 25 },
      { from: 6, to: 20, price: 20 },
      { from: 21, to: null, price: 15 },
    ])
    expect(tierPriceSpan(CAMERA)).toEqual({ min: 15, max: 25 })
  })

  it("refuses steps nobody could price by, each for its own reason", () => {
    expect(priceTiersProblem([], MAX_PRODUCT_PRICE)).toBe("TIERS_EMPTY")
    expect(priceTiersProblem([{ from: 2, price: 5 }], MAX_PRODUCT_PRICE)).toBe("TIER_FIRST_FROM")
    expect(priceTiersProblem([{ from: 1, price: 5 }, { from: 1, price: 4 }], MAX_PRODUCT_PRICE)).toBe("TIER_FROM_REPEATED")
    expect(priceTiersProblem([{ from: 1, price: -1 }], MAX_PRODUCT_PRICE)).toBe("TIER_INVALID")
    expect(priceTiersProblem([{ from: 1.5, price: 1 }], MAX_PRODUCT_PRICE)).toBe("TIER_INVALID")
    expect(priceTiersProblem([{ from: 1, price: MAX_PRODUCT_PRICE + 1 }], MAX_PRODUCT_PRICE)).toBe("TIER_INVALID")
    expect(priceTiersProblem(Array.from({ length: 9 }, (_, i) => ({ from: i + 1, price: 1 })), MAX_PRODUCT_PRICE)).toBe("TIERS_TOO_MANY")
    expect(priceTiersProblem(CAMERA, MAX_PRODUCT_PRICE)).toBeNull()
  })

  it("reads a damaged copy of the steps as «no steps», not as a crash", () => {
    expect(readPriceTiers(null)).toBeNull()
    expect(readPriceTiers("[]")).toBeNull()
    expect(readPriceTiers([])).toBeNull()
    expect(readPriceTiers([{ from: 3, price: 5 }])).toBeNull()
    expect(readPriceTiers([{ from: 1, price: 5 }, { from: 1, price: 6 }])).toBeNull()
    expect(readPriceTiers([{ from: 1 }])).toBeNull()
    expect(readPriceTiers([null])).toBeNull()
  })
})

describe("what a catalog row says about selling", () => {
  it("keeps a product saved before the question as it was: one price, paid once, «not chosen»", () => {
    const offer = catalogOfferOf({ unit: null })
    expect(offer).toEqual({ billingPeriod: null, priceMode: "fixed", priceTiers: null, optionalInQuote: false, unit: null })
    expect(billingPeriodOf(offer.billingPeriod)).toBe("once")
  })

  it("falls back to one price when a tiered product has no readable steps", () => {
    expect(catalogOfferOf({ priceMode: "tiered", priceTiers: [{ from: 4, price: 1 }] }).priceMode).toBe("fixed")
    expect(catalogOfferOf({ priceMode: "tiered", priceTiers: CAMERA, unit: " kamera " })).toMatchObject({ priceMode: "tiered", priceTiers: CAMERA, unit: "kamera" })
  })

  it("gives older readers the price of one unit", () => {
    expect(listPriceOf({ priceMode: "fixed", price: 150, priceTiers: null })).toBe(150)
    expect(listPriceOf({ priceMode: "tiered", price: 999, priceTiers: CAMERA })).toBe(25)
    expect(listPriceOf({ priceMode: "on_request", price: 40, priceTiers: null })).toBe(0)
  })

  it("derives the older line type from how it is paid", () => {
    expect(lineTypeForBilling("month")).toBe("subscription")
    expect(lineTypeForBilling("year")).toBe("subscription")
    expect(lineTypeForBilling("once")).toBe("service")
  })
})

describe("what a product route writes", () => {
  it("sets a tiered product's price to its first step, whatever price the request carried", () => {
    const write = resolveOfferWrite({ price: 999, priceMode: "tiered", priceTiers: [CAMERA[1], CAMERA[0], CAMERA[2]], billingPeriod: "month" }, null)
    expect(write).toEqual({ ok: true, data: { productType: "subscription", priceMode: "tiered", priceTiers: CAMERA, price: 25 } })
  })

  it("refuses a tiered product without steps and names the reason", () => {
    expect(resolveOfferWrite({ price: 5, priceMode: "tiered" }, null)).toEqual({ ok: false, code: "TIERS_EMPTY" })
    expect(resolveOfferWrite({ priceMode: "tiered", priceTiers: [{ from: 2, price: 5 }] }, null)).toEqual({ ok: false, code: "TIER_FIRST_FROM" })
  })

  it("makes «by agreement» priceless, stepless and optional", () => {
    expect(resolveOfferWrite({ price: 300, priceMode: "on_request", optionalInQuote: false, priceTiers: CAMERA }, null)).toEqual({
      ok: true,
      data: { priceMode: "on_request", price: 0, priceTiers: null, optionalInQuote: true },
    })
  })

  it("judges a partial update against what the product already is", () => {
    // Only the price arrives, the product is tiered: the price stays the first step.
    expect(resolveOfferWrite({ price: 7 }, { priceMode: "tiered", priceTiers: CAMERA })).toEqual({
      ok: true,
      data: { priceMode: "tiered", priceTiers: CAMERA, price: 25 },
    })
    // Back to one price: the steps go.
    expect(resolveOfferWrite({ priceMode: "fixed", price: 30 }, { priceMode: "tiered", priceTiers: CAMERA })).toEqual({
      ok: true,
      data: { priceMode: "fixed", priceTiers: null },
    })
  })

  it("touches nothing about the price when the request does not", () => {
    expect(touchesPrice({ billingPeriod: "month" })).toBe(false)
    expect(resolveOfferWrite({ billingPeriod: "month" }, null)).toEqual({ ok: true, data: { productType: "subscription" } })
    // A tab opened before this form names the type itself — it is kept.
    expect(resolveOfferWrite({ billingPeriod: "month", productType: "license" }, null)).toEqual({ ok: true, data: {} })
  })
})
