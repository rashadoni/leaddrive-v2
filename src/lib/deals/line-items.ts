/**
 * A deal's product lines, and its amount from them (owner 2026-10-26: «товары
 * в сделке: строки с товарами, сумма сделки из них»; mockup accepted).
 *
 * - While a deal has lines, its valueAmount is their sum — written here, in the
 *   same transaction as the lines, and kept by updateDealCommand (it ignores a
 *   typed amount and refuses a currency change for such a deal).
 * - Prices are in the deal's currency. A catalog product priced in another
 *   currency comes in with no price: there are no exchange rates to convert it
 *   (see leaddrive-multicurrency-no-fx), so a line without a price counts 0 and
 *   the screen asks for one.
 * - Name and SKU are copied from the catalog; a later catalog change does not
 *   rewrite what was agreed.
 * - A line of a product paid every month or every year counts over the same 12
 *   months a quote counts when it has no term (src/lib/cpq/blocks.ts,
 *   `DEFAULT_COUNTED_MONTHS`): 8 cameras at 20 a month are 1 920 in the deal,
 *   not 160 (owner 2026-12-05, «Продукты и КП с подпиской»). How a line is paid
 *   is read from its catalog product when the lines are read or saved; a line
 *   without a product, or of a product with no period, is paid once. A line that
 *   came from a quote says it itself (`billingPeriod` on the row,
 *   src/lib/cpq/deal-from-quote.ts) until another product is put in its place.
 * Runs inside the caller's tenant scope.
 */
import { z } from "zod"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { withDealEvents } from "./deal-events"
import { markPurchasesOfChangedLines, type DealLineChange } from "@/lib/procurement/deal-changes"
import { plannedCostsFor } from "@/lib/procurement/product-costs"
import { DEFAULT_COUNTED_MONTHS } from "@/lib/cpq/blocks"
import { BILLING_PERIODS, catalogOfferOf, tierFor, type BillingPeriod, type PriceTier } from "@/lib/products/offer"

export const MAX_DEAL_LINES = 200

const money = z.number().finite().min(0).max(1e12)

export const dealLineInputSchema = z.strictObject({
  /** An existing line of this deal to keep (and update) rather than replace. */
  id: z.string().trim().min(1).max(60).optional(),
  productId: z.string().trim().min(1).max(60).nullable().optional(),
  name: z.string().trim().min(1).max(300),
  sku: z.string().trim().max(100).nullable().optional(),
  quantity: z.number().finite().gt(0).max(1e9),
  unitPrice: money.nullable(),
  discountPct: z.number().finite().min(0).max(100).default(0),
})

export const dealLinesInputSchema = z.strictObject({ lines: z.array(dealLineInputSchema).max(MAX_DEAL_LINES) })

export type DealLineInput = z.infer<typeof dealLineInputSchema>

const round2 = (value: number) => Math.round(value * 100) / 100

/** One line's total in the deal's currency; a line without a price counts 0. */
export function lineTotal(line: { quantity: number; unitPrice: number | null; discountPct: number }): number {
  if (line.unitPrice === null) return 0
  return round2(line.quantity * line.unitPrice * (1 - line.discountPct / 100))
}

export function linesTotal(lines: { quantity: number; unitPrice: number | null; discountPct: number }[]): number {
  return round2(lines.reduce((sum, line) => sum + lineTotal(line), 0))
}

/** How many times a line's total counts in the deal: a monthly line 12 times, a yearly one once a year of the 12 months. */
export function periodFactor(period: BillingPeriod | null | undefined): number {
  return period === "month" ? DEFAULT_COUNTED_MONTHS : period === "year" ? Math.ceil(DEFAULT_COUNTED_MONTHS / 12) : 1
}

/** The period a line carries itself — set by a quote; null: its product says. */
function ownPeriod(value: string | null | undefined): BillingPeriod | null {
  return (BILLING_PERIODS as readonly string[]).includes(value ?? "") ? (value as BillingPeriod) : null
}

type Priced = { quantity: number; unitPrice: number | null; discountPct: number; billingPeriod?: BillingPeriod | null }

/** The deal's amount: once-lines as they are, monthly and yearly ones over 12 months. */
export function dealAmount(lines: readonly Priced[]): number {
  return round2(lines.reduce((sum, line) => sum + lineTotal(line) * periodFactor(line.billingPeriod), 0))
}

/** The lines' totals by how they are paid — what the deal screen shows above the amount. */
export function periodSums(lines: readonly Priced[]): Record<BillingPeriod, number> {
  const sums: Record<BillingPeriod, number> = { once: 0, month: 0, year: 0 }
  for (const line of lines) sums[line.billingPeriod ?? "once"] += lineTotal(line)
  return { once: round2(sums.once), month: round2(sums.month), year: round2(sums.year) }
}

interface LineProduct {
  billingPeriod: BillingPeriod | null
  unit: string | null
  /** The price steps when the product is priced by quantity in the deal's currency. */
  priceTiers: PriceTier[] | null
}

type ProductReader = Pick<Prisma.TransactionClient, "product">

async function lineProducts(db: ProductReader, orgId: string, productIds: readonly string[], currency: string): Promise<Map<string, LineProduct>> {
  if (productIds.length === 0) return new Map()
  const rows = await db.product.findMany({
    where: { organizationId: orgId, id: { in: [...new Set(productIds)] } },
    select: { id: true, currency: true, billingPeriod: true, priceMode: true, priceTiers: true, unit: true },
  })
  return new Map(rows.map((row: { id: string; currency: string; billingPeriod: string | null; priceMode: string; priceTiers: unknown; unit: string | null }) => {
    const offer = catalogOfferOf(row)
    return [row.id, {
      billingPeriod: offer.billingPeriod,
      unit: offer.unit,
      priceTiers: offer.priceMode === "tiered" && row.currency === currency ? offer.priceTiers : null,
    }]
  }))
}

export interface DealLineView {
  id: string
  productId: string | null
  name: string
  sku: string | null
  quantity: number
  unitPrice: number | null
  discountPct: number
  /** The line's total for one period it is paid for (a month, a year, or once). */
  total: number
  billingPeriod: BillingPeriod | null
  unit: string | null
  priceTiers: PriceTier[] | null
}

export async function readDealLines(orgId: string, dealId: string): Promise<{ currency: string; lines: DealLineView[]; total: number; byPeriod: Record<BillingPeriod, number>; countedMonths: number } | null> {
  const deal = await prisma.deal.findFirst({ where: { id: dealId, organizationId: orgId }, select: { currency: true } })
  if (!deal) return null
  const rows = await prisma.dealLineItem.findMany({ where: { organizationId: orgId, dealId }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] })
  const products = await lineProducts(prisma, orgId, rows.map((row: { productId: string | null }) => row.productId).filter((id: string | null): id is string => Boolean(id)), deal.currency)
  const lines: DealLineView[] = rows.map((row) => {
    const line = {
      quantity: decimalToNumber(row.quantity),
      unitPrice: row.unitPrice === null ? null : decimalToNumber(row.unitPrice),
      discountPct: decimalToNumber(row.discountPct),
    }
    const product = row.productId ? products.get(row.productId) : undefined
    return {
      id: row.id, productId: row.productId, name: row.name, sku: row.sku, ...line, total: lineTotal(line),
      billingPeriod: ownPeriod(row.billingPeriod) ?? product?.billingPeriod ?? null, unit: product?.unit ?? null, priceTiers: product?.priceTiers ?? null,
    }
  })
  return { currency: deal.currency, lines, total: dealAmount(lines), byPeriod: periodSums(lines), countedMonths: DEFAULT_COUNTED_MONTHS }
}

export async function dealHasLines(orgId: string, dealId: string, db: Pick<Prisma.TransactionClient, "dealLineItem"> = prisma): Promise<boolean> {
  return (await db.dealLineItem.count({ where: { organizationId: orgId, dealId } })) > 0
}

export class DealLinesError extends Error {
  constructor(readonly code: "DEAL_NOT_FOUND" | "PRODUCT_NOT_FOUND", message: string) {
    super(message)
    this.name = "DealLinesError"
  }
}

/**
 * Replace all lines of a deal and set its amount to their sum. With no lines
 * the amount is left as it was — the person types it again, as before.
 */
export async function replaceDealLines(
  orgId: string,
  userId: string | null,
  dealId: string,
  /** `billingPeriod` — a quote's line says how it is paid; a line without it keeps what it had. */
  lines: (DealLineInput & { billingPeriod?: BillingPeriod })[],
  /** `currency` — the currency these lines are priced in, when it becomes the deal's too. */
  options: { currency?: string; from?: "quote" } = {},
) {
  const productIds = [...new Set(lines.map((line) => line.productId).filter((id): id is string => Boolean(id)))]
  const changes: DealLineChange[] = []
  const result = await prisma.$transaction(async (tx) => {
    const deal = await tx.deal.findFirst({ where: { id: dealId, organizationId: orgId }, select: { id: true, name: true, valueAmount: true, currency: true } })
    if (!deal) throw new DealLinesError("DEAL_NOT_FOUND", "Deal not found")
    const currency = options.currency ?? deal.currency
    const products = await lineProducts(tx, orgId, productIds, currency)
    if (products.size !== productIds.length) throw new DealLinesError("PRODUCT_NOT_FOUND", "Product not found")
    // A line sent with its id is updated in place and keeps the id: a purchase
    // request or order for a customer order points at the deal line it buys
    // for (docs/sales-procurement/README.md). Lines not sent are deleted; lines
    // without a known id are new.
    const existing = await tx.dealLineItem.findMany({ where: { organizationId: orgId, dealId }, select: { id: true, name: true, quantity: true, productId: true, billingPeriod: true } })
    type Existing = { id: string; name: string; quantity: Prisma.Decimal; productId: string | null; billingPeriod: string | null }
    // The planned cost (procurement-costs) is not part of what the line editor
    // sends: a kept line keeps it, a new line or a line switched to another
    // product takes the product's purchase price in the deal's currency.
    const plannedCosts = await plannedCostsFor(tx, orgId, productIds, currency)
    const plannedFor = (productId: string | null | undefined) => (productId ? plannedCosts.get(productId) ?? null : null)
    const known = new Map<string, Existing>(existing.map((row: Existing) => [row.id, row]))
    const kept = new Set(lines.map((line) => line.id).filter((id): id is string => !!id && known.has(id)))
    for (const row of existing as Existing[]) {
      if (!kept.has(row.id)) changes.push({ id: row.id, name: row.name, change: "removed" })
    }
    await tx.dealLineItem.deleteMany({ where: { organizationId: orgId, dealId, id: { notIn: [...kept] } } })
    const periodOf = (line: (typeof lines)[number]): BillingPeriod | null => {
      if (line.billingPeriod) return line.billingPeriod
      const before = line.id ? known.get(line.id) : undefined
      return before && before.productId === (line.productId ?? null) ? ownPeriod(before.billingPeriod) : null
    }
    const fields = (line: (typeof lines)[number], index: number) => ({
      productId: line.productId ?? null,
      name: line.name,
      sku: line.sku ?? null,
      quantity: new Prisma.Decimal(line.quantity),
      unitPrice: line.unitPrice === null ? null : new Prisma.Decimal(line.unitPrice),
      discountPct: new Prisma.Decimal(line.discountPct),
      billingPeriod: periodOf(line),
      sortOrder: index,
    })
    for (const [index, line] of lines.entries()) {
      if (line.id && kept.has(line.id)) {
        const before = known.get(line.id)!
        if (before.name !== line.name) changes.push({ id: line.id, name: line.name, change: "name" })
        else if (!before.quantity.equals(new Prisma.Decimal(line.quantity))) changes.push({ id: line.id, name: line.name, change: "quantity" })
        const productChanged = (line.productId ?? null) !== before.productId
        await tx.dealLineItem.update({ where: { id: line.id }, data: { ...fields(line, index), ...(productChanged || currency !== deal.currency ? { plannedUnitCost: plannedFor(line.productId) } : {}) } })
      }
    }
    const fresh = lines.map((line, index) => ({ line, index })).filter(({ line }) => !(line.id && kept.has(line.id)))
    if (fresh.length > 0) {
      await tx.dealLineItem.createMany({
        data: fresh.map(({ line, index }) => ({ organizationId: orgId, dealId, ...fields(line, index), plannedUnitCost: plannedFor(line.productId) })),
      })
    }
    const before = decimalToNumber(deal.valueAmount)
    const after = lines.length > 0
      ? dealAmount(lines.map((line) => ({ ...line, billingPeriod: periodOf(line) ?? (line.productId ? products.get(line.productId)?.billingPeriod ?? null : null) })))
      : before
    if (lines.length > 0) {
      await withDealEvents(tx, orgId, [dealId], async (t) => ({
        value: await t.deal.updateMany({ where: { id: dealId, organizationId: orgId }, data: { valueAmount: new Prisma.Decimal(after), currency } }),
      }))
    }
    return { name: deal.name, before, after }
  })
  if (result.before !== result.after) {
    void logAudit(orgId, "update", "deal", dealId, result.name, { oldValue: { valueAmount: result.before }, newValue: { valueAmount: result.after, from: options.from ?? "line_items" }, userId: userId ?? undefined })
  }
  if (changes.length > 0) await markPurchasesOfChangedLines(orgId, userId, dealId, result.name, changes)
  return readDealLines(orgId, dealId)
}

/**
 * «Next best offers» → «Əlavə et»: one product as a line (quantity 1). Its
 * price when it is in the deal's currency, none otherwise.
 */
export async function addProductLine(orgId: string, userId: string | null, dealId: string, productId: string) {
  const [current, product] = await Promise.all([
    readDealLines(orgId, dealId),
    prisma.product.findFirst({ where: { id: productId, organizationId: orgId }, select: { id: true, name: true, sku: true, price: true, currency: true, priceMode: true, priceTiers: true } }),
  ])
  if (!current) throw new DealLinesError("DEAL_NOT_FOUND", "Deal not found")
  if (!product) throw new DealLinesError("PRODUCT_NOT_FOUND", "Product not found")
  const lines: DealLineInput[] = current.lines.map(({ id, productId, name, sku, quantity, unitPrice, discountPct }) => ({ id, productId, name, sku, quantity, unitPrice, discountPct }))
  lines.push({
    productId: product.id,
    name: product.name,
    sku: product.sku,
    quantity: 1,
    unitPrice: product.currency !== current.currency ? null : offerUnitPrice(product, 1),
    discountPct: 0,
  })
  return replaceDealLines(orgId, userId, dealId, lines.slice(0, MAX_DEAL_LINES))
}

/** A catalog product's price for this quantity: its step when priced by quantity; none «by agreement». */
function offerUnitPrice(product: { price: number; priceMode: unknown; priceTiers: unknown }, quantity: number): number | null {
  const offer = catalogOfferOf(product)
  if (offer.priceMode === "on_request") return null
  if (offer.priceMode === "tiered" && offer.priceTiers && offer.priceTiers.length > 0) return tierFor(offer.priceTiers, quantity).price
  return product.price
}
