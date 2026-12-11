/**
 * What the two quote routes accept for a line and for the quote's terms, and what they write
 * (POST /api/v1/quotes and PATCH /api/v1/quotes/[id] kept two copies of the same schema; with
 * blocks, steps and «by agreement» the copies would have drifted on the first change).
 *
 * The request does not decide a price that the line's own data decides:
 *   - a line with price steps costs what its quantity reached (`tierFor`), whatever `unitPrice`
 *     the request carried — otherwise the screen and the PDF could show different prices;
 *   - a line «by agreement» has no price, no discount and no total, and is optional.
 */
import { z } from "zod"
import { computeLineTotal } from "@/lib/cpq/totals"
import { quoteBlocks, MAX_TERM_MONTHS, MAX_TRIAL_DAYS, type BlockLine, type QuoteBlocks } from "@/lib/cpq/blocks"
import { isValidLineQuantity, LINE_TYPES } from "@/lib/cpq/line-types"
import { BILLING_PERIODS, MAX_PRICE_TIERS, MAX_UNIT_LENGTH, readPriceTiers, tierFor, type BillingPeriod, type PriceTier } from "@/lib/products/offer"

type NumIn = number | string

/**
 * "0" / 0 / null / undefined count as «not supplied» for the amount-or-percent rule — the same
 * convention `computeLineTotal` uses.
 */
export function asPositive(v: unknown): boolean {
  if (v === undefined || v === null) return false
  const n = typeof v === "string" ? Number(v) : (v as number)
  return Number.isFinite(n) && n > 0
}

export function asNonNegative(v: unknown): boolean {
  if (v === undefined || v === null) return true
  const n = typeof v === "string" ? Number(v) : (v as number)
  return Number.isFinite(n) && n >= 0
}

function asPercent(v: unknown): boolean {
  if (v === undefined || v === null) return true
  const n = typeof v === "string" ? Number(v) : (v as number)
  return Number.isFinite(n) && n >= 0 && n <= 100
}

const numIn = z.union([z.number(), z.string()])

export const lineItemSchema = z
  .object({
    productId: z.string().min(1).max(50).nullable().optional(),
    productName: z.string().min(1).max(200),
    sku: z.string().max(64).nullable().optional(),
    productType: z.enum(LINE_TYPES).optional(),
    description: z.string().max(2000).nullable().optional(),
    quantity: numIn.optional(),
    unitPrice: numIn,
    lineDiscountAmount: numIn.nullable().optional(),
    lineDiscountPct: numIn.nullable().optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    billingPeriod: z.enum(BILLING_PERIODS).optional(),
    unit: z.string().trim().max(MAX_UNIT_LENGTH).nullable().optional(),
    optional: z.boolean().optional(),
    priceOnRequest: z.boolean().optional(),
    priceTiers: z.array(z.object({ from: z.number(), price: z.number() })).max(MAX_PRICE_TIERS).nullable().optional(),
  })
  .refine(
    (li) => !(asPositive(li.lineDiscountAmount) && asPositive(li.lineDiscountPct)),
    { message: "lineDiscountAmount and lineDiscountPct are mutually exclusive — supply at most one" },
  )
  .refine((li) => asNonNegative(li.lineDiscountAmount), { message: "lineDiscountAmount must be ≥ 0" })
  .refine((li) => asNonNegative(li.lineDiscountPct), { message: "lineDiscountPct must be ≥ 0" })
  .refine((li) => isValidLineQuantity(li.productType, li.quantity), { message: "quantity must be a whole number ≥ 1 (or > 0 for service)" })
  .refine((li) => asNonNegative(li.unitPrice), { message: "unitPrice must be ≥ 0" })
  .refine((li) => !li.priceTiers || readPriceTiers(li.priceTiers) !== null, { message: "priceTiers must start from 1 and not repeat a quantity" })

export type LineItemInput = z.infer<typeof lineItemSchema>

/** The quote's own terms — the same six fields on create and on update. */
export const quoteTermsShape = {
  monthlyDiscountPct: numIn.nullable().optional(),
  yearlyDiscountPct: numIn.nullable().optional(),
  /** The optional block's discount: lowers the price each option shows, enters no total. */
  optionalDiscountPct: numIn.nullable().optional(),
  vatPct: numIn.nullable().optional(),
  termMonths: z.number().int().min(1).max(MAX_TERM_MONTHS).nullable().optional(),
  trialDays: z.number().int().min(1).max(MAX_TRIAL_DAYS).nullable().optional(),
  /** Show the customer the sum over the term (page and PDF). */
  showTermTotal: z.boolean().optional(),
}

export function quoteTermsProblem(q: { monthlyDiscountPct?: unknown; yearlyDiscountPct?: unknown; optionalDiscountPct?: unknown; vatPct?: unknown }): string | null {
  if (!asPercent(q.monthlyDiscountPct)) return "monthlyDiscountPct must be between 0 and 100"
  if (!asPercent(q.yearlyDiscountPct)) return "yearlyDiscountPct must be between 0 and 100"
  if (!asPercent(q.optionalDiscountPct)) return "optionalDiscountPct must be between 0 and 100"
  if (!asPercent(q.vatPct)) return "vatPct must be between 0 and 100"
  return null
}

/** A line as it is written to `quote_line_items` (without quoteId). */
export interface ResolvedLine {
  productId: string | null
  productName: string
  sku: string | null
  productType: string
  description: string | null
  quantity: string
  unitPrice: string
  lineDiscountAmount: string
  lineDiscountPct: string | null
  lineTotal: string
  sortOrder: number
  billingPeriod: BillingPeriod
  unit: string | null
  optional: boolean
  priceOnRequest: boolean
  priceTiers: PriceTier[] | null
}

export function resolveQuoteLines(lines: readonly LineItemInput[]): ResolvedLine[] {
  return lines.map((li, index) => {
    const quantity = (li.quantity ?? 1).toString()
    const base = {
      productId: li.productId ?? null,
      productName: li.productName,
      sku: li.sku ?? null,
      productType: li.productType ?? "other",
      description: li.description ?? null,
      quantity,
      sortOrder: li.sortOrder ?? index,
      billingPeriod: li.billingPeriod ?? "once",
      unit: li.unit?.trim() ? li.unit.trim() : null,
    }
    if (li.priceOnRequest) {
      return { ...base, unitPrice: "0", lineDiscountAmount: "0", lineDiscountPct: null, lineTotal: "0", optional: true, priceOnRequest: true, priceTiers: null }
    }
    const priceTiers = li.priceTiers ? readPriceTiers(li.priceTiers) : null
    const unitPrice = priceTiers ? String(tierFor(priceTiers, Number(quantity)).price) : li.unitPrice.toString()
    const lineTotal = computeLineTotal({ quantity, unitPrice, lineDiscountAmount: li.lineDiscountAmount, lineDiscountPct: li.lineDiscountPct })
    return {
      ...base,
      unitPrice,
      lineDiscountAmount: (li.lineDiscountAmount ?? 0).toString(),
      lineDiscountPct: li.lineDiscountPct != null ? li.lineDiscountPct.toString() : null,
      lineTotal: lineTotal.toString(),
      optional: li.optional === true,
      priceOnRequest: false,
      priceTiers,
    }
  })
}

export interface QuoteTerms {
  discountAmount?: NumIn | null
  discountPct?: NumIn | null
  monthlyDiscountPct?: NumIn | null
  yearlyDiscountPct?: NumIn | null
  optionalDiscountPct?: NumIn | null
  vatPct?: NumIn | null
  termMonths?: number | null
}

/** The two persisted totals of a quote, from its lines as written and its terms. */
export function rollUpQuoteBlocks(lines: readonly BlockLine[], terms: QuoteTerms): { subtotal: string; totalAmount: string; blocks: QuoteBlocks } {
  const blocks = quoteBlocks({
    lines,
    discounts: {
      once: { amount: terms.discountAmount, pct: terms.discountPct },
      month: { pct: terms.monthlyDiscountPct },
      year: { pct: terms.yearlyDiscountPct },
      optional: { pct: terms.optionalDiscountPct },
    },
    vatPct: terms.vatPct,
    termMonths: terms.termMonths,
  })
  return { subtotal: blocks.subtotal.toFixed(2), totalAmount: blocks.contractValue.toFixed(2), blocks }
}
