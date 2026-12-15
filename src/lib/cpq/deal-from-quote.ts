/**
 * What a quote tells its deal (owner 2026-12-14, on a deal that still said 1 500 after its quote had gone to
 * the customer: «если я отправляю кп, то эта карточка должна сама изменяться везде, где есть данные»).
 *
 * The quote is the newest word on what is sold, for how much and until when, so once it is with the customer
 * the deal says the same:
 *  - product lines — the quote's own, without options and lines «by agreement»; the deal's amount is their
 *    sum, as for any deal with lines (src/lib/deals/line-items.ts): without VAT, monthly lines over 12 months;
 *  - the currency;
 *  - the close date — the quote's last day;
 *  - an own field of the kind «list» (one value or several) that names the products (`ownProductValues`);
 *  - the stage — forward to the pipeline's proposal stage, never back (the server part).
 *
 * Pure: the server part is deal-from-quote-store.ts.
 */
import { blockOf, toCents, type BlockLine } from "@/lib/cpq/blocks"
import { quoteToProtocol } from "@/lib/cpq/quote-to-protocol"
import type { BillingPeriod } from "@/lib/products/offer"
import { normalizeOwnValue, type OwnFieldDef } from "@/lib/custom-fields/own-fields"

type NumIn = number | string | { toString(): string } | null | undefined

export interface QuoteForDealLine extends BlockLine {
  productId: string | null
  productName: string
  sku: string | null
  unit: string | null
  quantity: NumIn
  unitPrice: NumIn
  lineDiscountAmount?: NumIn
  lineDiscountPct?: NumIn
}

export interface QuoteForDeal {
  currency: string
  validUntil: Date | null
  lineItems: readonly QuoteForDealLine[]
  discountAmount?: NumIn
  discountPct?: NumIn
  monthlyDiscountPct?: NumIn
  yearlyDiscountPct?: NumIn
}

export interface DealLineFromQuote {
  productId: string | null
  name: string
  sku: string | null
  quantity: number
  unitPrice: number
  discountPct: number
  billingPeriod: BillingPeriod
}

const num = (value: NumIn): number => {
  const parsed = Number(value?.toString() ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * The quote's lines as the deal keeps them. A line's own percent stays a percent; a discount the deal's line
 * has no place for — a sum off the line, or the block's discount — goes into the price, as it does in the
 * price protocol an accepted quote makes.
 */
export function dealLinesFromQuote(quote: QuoteForDeal): DealLineFromQuote[] {
  const taken = quote.lineItems.filter((line) => blockOf(line) !== "optional")
  const net = quoteToProtocol({ ...quote, lines: taken.map((line) => ({ ...line, quantity: line.quantity })) }, new Date(0)).lines
  const blockDiscounted: Record<BillingPeriod, boolean> = {
    once: num(quote.discountAmount) > 0 || num(quote.discountPct) > 0,
    month: num(quote.monthlyDiscountPct) > 0,
    year: num(quote.yearlyDiscountPct) > 0,
  }
  return taken.map((line, index) => {
    const period = blockOf(line) as BillingPeriod
    const quantity = num(line.quantity) > 0 ? num(line.quantity) : 1
    const pct = Math.min(100, Math.max(0, num(line.lineDiscountPct)))
    const asWritten = num(line.unitPrice)
    // Kept as written only when the deal's own rule counts the line to the same cent.
    const same = !blockDiscounted[period] && num(line.lineDiscountAmount) <= 0
      && Math.round(quantity * asWritten * (1 - pct / 100) * 100) === toCents(line.lineTotal)
    return {
      productId: line.productId,
      name: line.productName.trim().slice(0, 300),
      sku: line.sku?.trim().slice(0, 100) || null,
      quantity,
      unitPrice: same ? asWritten : net[index].unitPrice ?? 0,
      discountPct: same ? pct : 0,
      billingPeriod: period,
    }
  })
}

/** Two states of a quote say the same to the deal: a save of its notes must not undo the deal's own edits. */
export function saysTheSameToDeal(before: QuoteForDeal, after: QuoteForDeal): boolean {
  const said = (quote: QuoteForDeal) => JSON.stringify([quote.currency, quote.validUntil?.toISOString().slice(0, 10) ?? null, dealLinesFromQuote(quote)])
  return said(before) === said(after)
}

const fold = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase()

/**
 * Own fields that name the product: a «list» field one of whose options is called exactly like a product of
 * the quote. A one-choice list takes the dearest such product; a value already naming one of the quote's
 * products stays. A «several values» list holds every product of the quote it has an option for, beside what
 * it held. A field only the administrator changes is left alone.
 */
export function ownProductValues(
  defs: readonly Pick<OwnFieldDef, "fieldName" | "fieldType" | "options" | "adminOnly">[],
  stored: Record<string, unknown>,
  lines: readonly DealLineFromQuote[],
): Record<string, string | string[]> {
  const worth = (line: DealLineFromQuote) => line.quantity * line.unitPrice * (1 - line.discountPct / 100)
  const names = [...lines].sort((a, b) => worth(b) - worth(a)).map((line) => fold(line.name))
  const values: Record<string, string | string[]> = {}
  for (const def of defs) {
    if (def.adminOnly) continue
    if (def.fieldType === "multiselect") {
      const held = normalizeOwnValue(def, stored[def.fieldName])
      const current = Array.isArray(held) ? held : []
      const named = def.options.filter((option) => names.includes(fold(option)))
      if (named.every((option) => current.includes(option))) continue
      values[def.fieldName] = [...new Set([...current, ...named])]
      continue
    }
    if (def.fieldType !== "select") continue
    const current = stored[def.fieldName]
    if (typeof current === "string" && names.includes(fold(current))) continue
    for (const name of names) {
      const option = def.options.find((candidate) => fold(candidate) === name)
      if (option) { values[def.fieldName] = option; break }
    }
  }
  return values
}

/** Which of the deal's lines a quote's line is: the same product, else the same name — so it keeps its id and what was bought for it. */
export function matchDealLines(
  existing: readonly { id: string; productId: string | null; name: string }[],
  lines: readonly DealLineFromQuote[],
): (DealLineFromQuote & { id?: string })[] {
  const free = [...existing]
  const take = (test: (row: { productId: string | null; name: string }) => boolean) => {
    const index = free.findIndex(test)
    return index < 0 ? undefined : free.splice(index, 1)[0].id
  }
  return lines.map((line) => {
    const id = line.productId
      ? take((row) => row.productId === line.productId)
      : take((row) => row.productId === null && fold(row.name) === fold(line.name))
    return id ? { ...line, id } : line
  })
}

/** A deal's line as `GET /api/v1/deals/[id]/line-items` gives it. */
export interface DealLineForQuote {
  productId: string | null
  name: string
  sku: string | null
  quantity: number
  unitPrice: number | null
  discountPct: number
  billingPeriod: BillingPeriod | null
  unit: string | null
}

/**
 * The way back: what a new quote of a deal starts with (owner 2026-12-14: «создать КП на основании сделки») —
 * the deal's products at the deal's prices. A line nobody has priced yet is «by agreement», never free.
 */
export function quoteLinesFromDeal(lines: readonly DealLineForQuote[]) {
  return lines.map((line, index) => ({
    productId: line.productId,
    productName: line.name.slice(0, 200),
    sku: line.sku?.slice(0, 64) || null,
    // Only a service is sold in parts (src/lib/cpq/line-types.ts).
    ...(Number.isInteger(line.quantity) ? {} : { productType: "service" as const }),
    quantity: line.quantity,
    unitPrice: line.unitPrice ?? 0,
    ...(line.unitPrice === null ? { priceOnRequest: true } : line.discountPct > 0 ? { lineDiscountPct: line.discountPct } : {}),
    billingPeriod: line.billingPeriod ?? ("once" as const),
    unit: line.unit,
    sortOrder: index,
  }))
}
