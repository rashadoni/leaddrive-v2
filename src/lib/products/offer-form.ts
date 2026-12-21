/**
 * The product form's side of «how a product is sold» (rules — src/lib/products/offer.ts): what the
 * person types is text, what the route takes is numbers, and the form says why it cannot save
 * before the server has to.
 *
 * Pure: the form, the catalog table and their tests read the same functions.
 */
import { MAX_PRODUCT_PRICE } from "@/lib/products/pricing"
import {
  MAX_PRICE_TIERS,
  catalogOfferOf,
  priceTiersProblem,
  sortedTiers,
  tierFor,
  type BillingPeriod,
  type PriceMode,
  type PriceTier,
  type PriceTiersProblem,
} from "@/lib/products/offer"

export interface TierRow {
  from: string
  price: string
}

export interface OfferFormValue {
  /** `null` — not chosen yet (a new product) or never asked (an older one). */
  billingPeriod: BillingPeriod | null
  unit: string
  priceMode: PriceMode
  price: string
  tiers: TierRow[]
  optionalInQuote: boolean
}

export function emptyOfferForm(): OfferFormValue {
  return { billingPeriod: null, unit: "", priceMode: "fixed", price: "", tiers: [{ from: "1", price: "" }], optionalInQuote: false }
}

/** The form as a saved product fills it. */
export function offerFormOf(product: {
  billingPeriod?: unknown
  priceMode?: unknown
  priceTiers?: unknown
  optionalInQuote?: unknown
  unit?: unknown
  price?: unknown
}): OfferFormValue {
  const offer = catalogOfferOf(product)
  const price = Number(product.price)
  return {
    billingPeriod: offer.billingPeriod,
    unit: offer.unit ?? "",
    priceMode: offer.priceMode,
    price: Number.isFinite(price) && price > 0 ? String(price) : "",
    tiers: offer.priceTiers ? offer.priceTiers.map((tier) => ({ from: String(tier.from), price: String(tier.price) })) : [{ from: "1", price: Number.isFinite(price) && price > 0 ? String(price) : "" }],
    optionalInQuote: offer.optionalInQuote,
  }
}

const asNumber = (text: string): number => (text.trim() === "" ? Number.NaN : Number(text.replace(",", ".")))

/** The steps as typed, as numbers; a row that is not a number yet stays NaN and fails the check. */
export function typedTiers(rows: readonly TierRow[]): PriceTier[] {
  return rows.map((row) => ({ from: asNumber(row.from), price: asNumber(row.price) }))
}

/** The next step a person most likely adds: 1 → 6 → 21, then ten further each time. */
export function nextTierRow(rows: readonly TierRow[]): TierRow {
  const reached = typedTiers(rows).map((tier) => tier.from).filter((from) => Number.isInteger(from) && from >= 1)
  if (reached.length === 0) return { from: "1", price: "" }
  const last = Math.max(...reached)
  return { from: String(last <= 1 ? 6 : last <= 6 ? 21 : last + 10), price: "" }
}

export type OfferFormProblem = PriceTiersProblem | "BILLING_REQUIRED" | "PRICE_INVALID"

export interface OfferFormBody {
  billingPeriod: BillingPeriod | null
  unit: string | null
  priceMode: PriceMode
  price: number
  priceTiers: PriceTier[] | null
  optionalInQuote: boolean
}

/**
 * What the form sends, or why it cannot. `requireBilling` — a new product must say how it is paid;
 * an older one may be saved as it was («not chosen»).
 */
export function offerFormBody(value: OfferFormValue, options: { requireBilling: boolean }): { ok: true; body: OfferFormBody } | { ok: false; problem: OfferFormProblem } {
  if (options.requireBilling && !value.billingPeriod) return { ok: false, problem: "BILLING_REQUIRED" }
  const base = { billingPeriod: value.billingPeriod, unit: value.unit.trim() || null }
  if (value.priceMode === "on_request") {
    return { ok: true, body: { ...base, priceMode: "on_request", price: 0, priceTiers: null, optionalInQuote: true } }
  }
  if (value.priceMode === "tiered") {
    const tiers = typedTiers(value.tiers)
    const problem = priceTiersProblem(tiers, MAX_PRODUCT_PRICE)
    if (problem) return { ok: false, problem }
    const sorted = sortedTiers(tiers)
    return { ok: true, body: { ...base, priceMode: "tiered", price: sorted[0].price, priceTiers: sorted, optionalInQuote: value.optionalInQuote } }
  }
  const price = value.price.trim() === "" ? 0 : asNumber(value.price)
  if (!Number.isFinite(price) || price < 0 || price > MAX_PRODUCT_PRICE) return { ok: false, problem: "PRICE_INVALID" }
  return { ok: true, body: { ...base, priceMode: "fixed", price, priceTiers: null, optionalInQuote: value.optionalInQuote } }
}

export interface OfferPreview {
  /** The block of the quote the line would stand in. */
  block: BillingPeriod | "optional"
  onRequest: boolean
  unitPrice: number | null
  total: number | null
  /** The steps as they can be shown now — only the rows that are already numbers. */
  tiers: PriceTier[] | null
}

/** How the line would stand in a quote for this quantity — while the form is still being typed. */
export function offerPreview(value: OfferFormValue, quantity: number): OfferPreview {
  const period = value.billingPeriod ?? "once"
  if (value.priceMode === "on_request") return { block: "optional", onRequest: true, unitPrice: null, total: null, tiers: null }
  const block = value.optionalInQuote ? "optional" : period
  if (value.priceMode === "tiered") {
    const typed = typedTiers(value.tiers).filter((tier) => Number.isInteger(tier.from) && tier.from >= 1 && Number.isFinite(tier.price) && tier.price >= 0)
    const unique = sortedTiers(typed).filter((tier, index, all) => index === 0 || tier.from !== all[index - 1].from).slice(0, MAX_PRICE_TIERS)
    if (unique.length === 0 || unique[0].from !== 1) return { block, onRequest: false, unitPrice: null, total: null, tiers: null }
    const unitPrice = tierFor(unique, quantity).price
    return { block, onRequest: false, unitPrice, total: Math.round(unitPrice * quantity * 100) / 100, tiers: unique }
  }
  const price = value.price.trim() === "" ? 0 : asNumber(value.price)
  if (!Number.isFinite(price) || price < 0) return { block, onRequest: false, unitPrice: null, total: null, tiers: null }
  return { block, onRequest: false, unitPrice: price, total: Math.round(price * quantity * 100) / 100, tiers: null }
}

const MONTH_WORDS = ["month", "monthly", "месяц", "ежемесячно", "вмесяц", "каждыймесяц", "мес", "ay", "aylıq", "aylig", "h\u0259ray"]
const YEAR_WORDS = ["year", "yearly", "annual", "annually", "год", "ежегодно", "вгод", "каждыйгод", "il", "illik", "h\u0259ril"]
const ONCE_WORDS = ["once", "onetime", "oneoff", "разово", "одинраз", "единовременно", "разовый", "birdəfə", "birdəfəlik"]

/** «How it is paid» as a person writes it in a spreadsheet cell; `null` — the cell does not say. */
export function billingPeriodFromText(text: string | null | undefined): BillingPeriod | null {
  const norm = (text ?? "").toLowerCase().normalize("NFC").replace(/[^\p{L}]/gu, "")
  if (!norm) return null
  if (MONTH_WORDS.includes(norm)) return "month"
  if (YEAR_WORDS.includes(norm)) return "year"
  if (ONCE_WORDS.includes(norm)) return "once"
  return null
}
