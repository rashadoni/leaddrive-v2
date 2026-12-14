/**
 * The quote screen's side of «a quote in blocks» (rules — src/lib/cpq/blocks.ts): what the manager
 * types is text, and the totals on the screen are counted from it the same way the routes count
 * them when they save — so the number seen before «Save» is the number stored after it.
 *
 * Pure: the screen and its tests read the same functions.
 */
import { previewLineTotal, quoteBlocks, type QuoteBlocks } from "@/lib/cpq/blocks"
import { isDecimalLineType } from "@/lib/cpq/line-types"
import type { QuoteCustomerChoice } from "@/lib/cpq/quote-customer"
import {
  billingPeriodOf,
  catalogOfferOf,
  lineTypeForBilling,
  nextCheaperTier,
  readPriceTiers,
  tierFor,
  type BillingPeriod,
  type PriceTier,
} from "@/lib/products/offer"

/** VAT in Azerbaijan; the rate a quote adds when the manager ticks «add VAT on top». */
export const DEFAULT_VAT_PCT = 18

/**
 * The VAT a quote starts with for the customer just chosen (owner 2026-12-13: «физ лицо не платит 18%, у него это
 * число меняется»): a company — 18 % on top; a private person (no company of their own) — none. A deal
 * of a company is that company's (lead → deal → quote, 2026-12-14: the quote of a company's deal used to start
 * without VAT); a deal with no company tells nothing: null, leave the quote as it is.
 */
export function vatForCustomer(customer: Pick<QuoteCustomerChoice, "kind" | "companyId"> | null): string | null {
  if (!customer) return null
  if (customer.kind === "company") return String(DEFAULT_VAT_PCT)
  if (customer.kind === "person") return customer.companyId ? String(DEFAULT_VAT_PCT) : ""
  return customer.companyId ? String(DEFAULT_VAT_PCT) : null
}
export const DEFAULT_TRIAL_DAYS = 14
export const TERM_CHOICES = [12, 24, 36] as const

export interface EditorLine {
  /** Stable on the screen only — a saved line's id, or a made-up one for a new line. */
  key: string
  productId: string | null
  productName: string
  description: string
  sku: string
  productType: string
  quantity: string
  unitPrice: string
  lineDiscountAmount: string
  billingPeriod: BillingPeriod
  unit: string
  optional: boolean
  priceOnRequest: boolean
  priceTiers: PriceTier[] | null
}

export interface EditorTerms {
  /** The one-time block keeps the quote's older discount: an amount or a percent. */
  onceDiscountMode: "none" | "amount" | "pct"
  onceDiscountValue: string
  monthlyDiscountPct: string
  yearlyDiscountPct: string
  /** The optional block's discount, percent; "" — none. */
  optionalDiscountPct: string
  /** "" — prices are final as written. */
  vatPct: string
  termMonths: number | null
  /** "" — no trial. */
  trialDays: string
  /** The customer sees the sum over the term. */
  showTermTotal: boolean
}

let madeUp = 0
const newKey = () => `new-${Date.now().toString(36)}-${(madeUp += 1)}`

const text = (value: unknown): string => (value === null || value === undefined ? "" : String(value))
const positive = (value: unknown): boolean => Number(text(value)) > 0

/** A saved line as the screen edits it. */
export function editorLineOf(line: {
  id?: string
  productId?: string | null
  productName: string
  description?: string | null
  sku?: string | null
  productType?: string | null
  quantity: unknown
  unitPrice: unknown
  lineDiscountAmount?: unknown
  billingPeriod?: unknown
  unit?: string | null
  optional?: boolean | null
  priceOnRequest?: boolean | null
  priceTiers?: unknown
}): EditorLine {
  return {
    key: line.id ?? newKey(),
    productId: line.productId ?? null,
    productName: line.productName,
    description: line.description ?? "",
    sku: line.sku ?? "",
    productType: line.productType ?? "other",
    quantity: text(Number(text(line.quantity))) || "1",
    unitPrice: text(line.unitPrice),
    lineDiscountAmount: positive(line.lineDiscountAmount) ? text(line.lineDiscountAmount) : "",
    billingPeriod: billingPeriodOf(line.billingPeriod),
    unit: line.unit ?? "",
    optional: line.optional === true,
    priceOnRequest: line.priceOnRequest === true,
    priceTiers: readPriceTiers(line.priceTiers),
  }
}

/** A line the manager writes by hand: paid once, the price is theirs to type. */
export function customEditorLine(name: string): EditorLine {
  return {
    key: newKey(), productId: null, productName: name, description: "", sku: "", productType: "service", quantity: "1",
    unitPrice: "", lineDiscountAmount: "", billingPeriod: "once", unit: "", optional: false, priceOnRequest: false, priceTiers: null,
  }
}

/** A catalog product as a quote line: everything the product says about selling comes with it. */
export function editorLineFromProduct(product: {
  id: string
  name: string
  sku?: string | null
  description?: string | null
  productType?: string | null
  price: number
  unit?: unknown
  billingPeriod?: unknown
  priceMode?: unknown
  priceTiers?: unknown
  optionalInQuote?: unknown
}): EditorLine {
  const offer = catalogOfferOf(product)
  const onRequest = offer.priceMode === "on_request"
  return {
    key: newKey(),
    productId: product.id,
    productName: product.name,
    description: product.description ?? "",
    sku: product.sku ?? "",
    // A product that says how it is paid decides whether its quantity may be a fraction.
    productType: offer.billingPeriod ? lineTypeForBilling(offer.billingPeriod) : product.productType ?? "other",
    quantity: "1",
    unitPrice: onRequest ? "0" : String(offer.priceTiers ? tierFor(offer.priceTiers, 1).price : product.price),
    lineDiscountAmount: "",
    billingPeriod: offer.billingPeriod ?? "once",
    unit: offer.unit ?? "",
    optional: offer.optionalInQuote || onRequest,
    priceOnRequest: onRequest,
    priceTiers: offer.priceTiers,
  }
}

export function quantityOf(line: Pick<EditorLine, "quantity">): number {
  const quantity = Number(line.quantity)
  return Number.isFinite(quantity) && quantity > 0 ? quantity : 0
}

/** The price of one unit as the line stands now: the step its quantity reached, or the typed price. */
export function unitPriceOf(line: Pick<EditorLine, "quantity" | "unitPrice" | "priceTiers" | "priceOnRequest">): number {
  if (line.priceOnRequest) return 0
  if (line.priceTiers) return tierFor(line.priceTiers, quantityOf(line) || 1).price
  const price = Number(line.unitPrice)
  return Number.isFinite(price) && price >= 0 ? price : 0
}

export function lineSumOf(line: EditorLine): number {
  if (line.priceOnRequest) return 0
  return previewLineTotal({ quantity: quantityOf(line), unitPrice: unitPriceOf(line), lineDiscountAmount: line.lineDiscountAmount || null })
}

/** «13 more and the price becomes 15» — or null when more does not make it cheaper. */
export function nextTierHint(line: EditorLine): { more: number; price: number } | null {
  if (!line.priceTiers || line.priceOnRequest) return null
  const quantity = quantityOf(line) || 1
  const next = nextCheaperTier(line.priceTiers, quantity)
  return next ? { more: next.from - quantity, price: next.price } : null
}

/** One step of the − / + buttons; a line counted in whole units never goes below one. */
export function steppedQuantity(line: Pick<EditorLine, "quantity" | "productType">, delta: 1 | -1): string {
  const current = quantityOf(line) || 1
  const next = Math.round((current + delta) * 100) / 100
  if (isDecimalLineType(line.productType)) return String(next > 0 ? next : current)
  return String(Math.max(1, Math.round(next)))
}

/** A line the routes will take: it has a name and either a price or «by agreement». */
export function lineIsComplete(line: EditorLine): boolean {
  return line.productName.trim() !== "" && (line.priceOnRequest || line.priceTiers !== null || line.unitPrice.trim() !== "") && quantityOf(line) > 0
}

const percentOrNull = (value: string): number | null => (positive(value) ? Number(value) : null)

/** The quote's totals as the screen shows them — from what is typed, saved or not. */
export function editorBlocks(lines: readonly EditorLine[], terms: EditorTerms): QuoteBlocks {
  return quoteBlocks({
    lines: lines.filter(lineIsComplete).map((line) => ({
      billingPeriod: line.billingPeriod,
      optional: line.optional,
      priceOnRequest: line.priceOnRequest,
      lineTotal: lineSumOf(line),
    })),
    discounts: {
      once: terms.onceDiscountMode === "amount" ? { amount: terms.onceDiscountValue } : terms.onceDiscountMode === "pct" ? { pct: terms.onceDiscountValue } : {},
      month: { pct: terms.monthlyDiscountPct },
      year: { pct: terms.yearlyDiscountPct },
      optional: { pct: terms.optionalDiscountPct },
    },
    vatPct: percentOrNull(terms.vatPct),
    termMonths: terms.termMonths,
  })
}

/** The terms of a saved quote as the screen edits them. */
export function editorTermsOf(quote: {
  discountAmount?: unknown
  discountPct?: unknown
  monthlyDiscountPct?: unknown
  yearlyDiscountPct?: unknown
  optionalDiscountPct?: unknown
  vatPct?: unknown
  termMonths?: number | null
  trialDays?: number | null
  showTermTotal?: boolean | null
}): EditorTerms {
  const amount = positive(quote.discountAmount)
  const pct = !amount && positive(quote.discountPct)
  const percent = (value: unknown) => (positive(value) ? text(Number(text(value))) : "")
  return {
    onceDiscountMode: amount ? "amount" : pct ? "pct" : "none",
    onceDiscountValue: amount ? text(quote.discountAmount) : pct ? text(quote.discountPct) : "",
    monthlyDiscountPct: percent(quote.monthlyDiscountPct),
    yearlyDiscountPct: percent(quote.yearlyDiscountPct),
    optionalDiscountPct: percent(quote.optionalDiscountPct),
    vatPct: percent(quote.vatPct),
    termMonths: typeof quote.termMonths === "number" && quote.termMonths > 0 ? quote.termMonths : null,
    trialDays: typeof quote.trialDays === "number" && quote.trialDays > 0 ? String(quote.trialDays) : "",
    showTermTotal: quote.showTermTotal === true,
  }
}

/** The lines as the routes take them (src/lib/cpq/line-input.ts). */
export function editorLinesBody(lines: readonly EditorLine[]): Record<string, unknown>[] {
  return lines.filter(lineIsComplete).map((line, index) => ({
    productName: line.productName.trim(),
    quantity: String(quantityOf(line)),
    unitPrice: String(unitPriceOf(line)),
    sortOrder: index,
    productType: line.productType || "other",
    billingPeriod: line.billingPeriod,
    optional: line.optional || line.priceOnRequest,
    priceOnRequest: line.priceOnRequest,
    unit: line.unit.trim() || null,
    priceTiers: line.priceOnRequest ? null : line.priceTiers,
    ...(line.productId ? { productId: line.productId } : {}),
    ...(line.sku.trim() ? { sku: line.sku.trim() } : {}),
    ...(line.description.trim() ? { description: line.description.trim() } : {}),
    ...(!line.priceOnRequest && positive(line.lineDiscountAmount) ? { lineDiscountAmount: line.lineDiscountAmount } : {}),
  }))
}

/** The quote's terms as the routes take them. */
export function editorTermsBody(terms: EditorTerms): Record<string, unknown> {
  const trial = Number(terms.trialDays)
  return {
    discountAmount: terms.onceDiscountMode === "amount" ? terms.onceDiscountValue || "0" : "0",
    discountPct: terms.onceDiscountMode === "pct" ? terms.onceDiscountValue || "0" : null,
    monthlyDiscountPct: percentOrNull(terms.monthlyDiscountPct),
    yearlyDiscountPct: percentOrNull(terms.yearlyDiscountPct),
    optionalDiscountPct: percentOrNull(terms.optionalDiscountPct),
    vatPct: percentOrNull(terms.vatPct),
    termMonths: terms.termMonths,
    trialDays: Number.isInteger(trial) && trial > 0 ? trial : null,
    showTermTotal: terms.showTermTotal,
  }
}
