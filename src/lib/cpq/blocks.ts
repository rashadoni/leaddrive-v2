/**
 * A quote in blocks: what is paid once, what every month, what every year — and what is only
 * offered (owner 2026-12-05, mockup «Продукты и КП с подпиской» — «Давай»).
 *
 * Until this day a quote had one sum: a subscription of 160 a month and a one-time setup of 150
 * read «310», as if both were paid once. Now every line says how it is paid, and the quote never
 * adds a monthly sum to a one-time one. An optional line («1C integration — by agreement») is shown
 * to the customer and counted nowhere.
 *
 * Each block has its own discount and, when the quote adds VAT on top, its own VAT line:
 *   gross (lines) − discount = net;  net × VAT% = vat;  net + vat = total.
 * The one-time block keeps the quote's older discount fields (an amount or a percent — every quote
 * written before this day is one one-time block, and reads exactly as it did). Recurring blocks take
 * a percent only: an absolute discount «per month» is a different price, not a discount.
 *
 * The optional block has a discount too (owner 2026-12-07: «скидка тут только на главные продукты,
 * на дополнительные нет») — a percent, because its lines are paid in different ways. It has no sum
 * to take the discount from: the customer may take one option and leave another, so every option
 * carries its own discounted price (`optionalLineFigures`). Options are still counted in no total.
 *
 * One number still has to stand for the whole quote — in the list, in the deal, in the contract
 * draft an accepted quote becomes: the value over the term, `contractValue` =
 *   once + month × M + year × ⌈M / 12⌉,  M = the quote's term in months, 12 when none is set.
 *
 * Pure, and in whole cents: the screen counts with it while the manager types, the routes with it
 * when they save, the PDF with it when it prints — one rule, three readers.
 */
import { billingPeriodOf, type BillingPeriod } from "@/lib/products/offer"

type NumLike = number | string | { toString(): string }

export const BLOCK_KEYS = ["month", "year", "once"] as const
export const DEFAULT_COUNTED_MONTHS = 12
export const MAX_TERM_MONTHS = 120
export const MAX_TRIAL_DAYS = 365

export interface BlockLine {
  billingPeriod?: unknown
  optional?: boolean | null
  priceOnRequest?: boolean | null
  lineTotal: NumLike
}

export interface BlockDiscountInput {
  /** Absolute discount — the one-time block only. Wins over `pct` when both are set. */
  amount?: NumLike | null
  pct?: NumLike | null
}

export interface QuoteBlocksInput {
  lines: readonly BlockLine[]
  discounts?: { once?: BlockDiscountInput; month?: BlockDiscountInput; year?: BlockDiscountInput; optional?: { pct?: NumLike | null } }
  /** VAT added on top of every block, percent; null / 0 — prices are final as written. */
  vatPct?: NumLike | null
  termMonths?: number | null
}

export interface BlockFigures {
  key: BillingPeriod
  lineCount: number
  gross: number
  discount: number
  /** The percent the discount was counted from, when it was a percent. */
  discountPct: number | null
  net: number
  vat: number
  total: number
}

export interface QuoteBlocks {
  once: BlockFigures
  month: BlockFigures
  year: BlockFigures
  /** Lines shown to the customer and counted nowhere. */
  optionalCount: number
  /** The optional block's discount, percent; 0 — none. It enters no total: see `optionalLineFigures`. */
  optionalDiscountPct: number
  hasRecurring: boolean
  vatPct: number
  termMonths: number | null
  /** The months the value is counted over: the term, or 12 when the quote has none. */
  countedMonths: number
  /** Sum of the blocks' lines before discounts and VAT — the quote's `subtotal`. */
  subtotal: number
  /** The value over the counted months, VAT included — the quote's `totalAmount`. */
  contractValue: number
}

/** A decimal as whole cents, half-up, without a float in between («0.285» is 29, not 28). */
export function toCents(value: NumLike | null | undefined): number {
  if (value === null || value === undefined) return 0
  const text = (typeof value === "number" ? (Number.isFinite(value) ? value.toFixed(6) : "0") : value.toString()).trim()
  const match = /^(-?)(\d*)(?:\.(\d*))?$/.exec(text)
  if (!match || (match[2] === "" && !match[3])) {
    const parsed = Number(text)
    return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0
  }
  const whole = Number(match[2] || "0")
  const fraction = (match[3] ?? "").padEnd(3, "0")
  const cents = whole * 100 + Number(fraction.slice(0, 2)) + (Number(fraction[2]) >= 5 ? 1 : 0)
  return match[1] ? -cents : cents
}

function toNumber(value: NumLike | null | undefined): number {
  if (value === null || value === undefined) return 0
  const parsed = typeof value === "number" ? value : Number(value.toString())
  return Number.isFinite(parsed) ? parsed : 0
}

/** `part` percent of `cents`, half-up. The percent may carry two decimals (17.5). */
function percentOf(cents: number, percent: number): number {
  return Math.round((cents * Math.round(percent * 100)) / 10000)
}

/** Which block a line stands in; `optional` is the block that is counted nowhere. */
export function blockOf(line: Pick<BlockLine, "billingPeriod" | "optional" | "priceOnRequest">): BillingPeriod | "optional" {
  if (line.optional || line.priceOnRequest) return "optional"
  return billingPeriodOf(line.billingPeriod)
}

function blockFigures(key: BillingPeriod, lines: readonly BlockLine[], discount: BlockDiscountInput | undefined, vatPct: number): BlockFigures {
  const own = lines.filter((line) => blockOf(line) === key)
  const gross = own.reduce((sum, line) => sum + toCents(line.lineTotal), 0)
  const amount = key === "once" ? toCents(discount?.amount) : 0
  const pct = toNumber(discount?.pct)
  let off = 0
  let discountPct: number | null = null
  if (amount > 0) off = amount
  else if (pct > 0) {
    off = percentOf(gross, pct)
    discountPct = pct
  }
  off = Math.min(Math.max(off, 0), gross)
  const net = gross - off
  const vat = vatPct > 0 ? percentOf(net, vatPct) : 0
  return { key, lineCount: own.length, gross: gross / 100, discount: off / 100, discountPct, net: net / 100, vat: vat / 100, total: (net + vat) / 100 }
}

/** A discount percent as the blocks take it: 0 when absent or not a number, never past 100. */
export function discountPercentOf(value: NumLike | null | undefined): number {
  return Math.min(100, Math.max(0, toNumber(value)))
}

/**
 * One optional line under the optional block's discount: what it costs as written, what is taken
 * off, what the customer is offered. Per line and in whole cents — an option is taken or left on
 * its own, so its price must not depend on its neighbours. «By agreement» has no price: nothing
 * to take a discount from.
 */
export function optionalLineFigures(lineTotal: NumLike | null | undefined, pct: NumLike | null | undefined): { gross: number; discount: number; net: number } {
  const gross = Math.max(0, toCents(lineTotal))
  const off = Math.min(gross, percentOf(gross, discountPercentOf(pct)))
  return { gross: gross / 100, discount: off / 100, net: (gross - off) / 100 }
}

export function countedMonthsOf(termMonths: number | null | undefined): number {
  return typeof termMonths === "number" && Number.isInteger(termMonths) && termMonths > 0 ? termMonths : DEFAULT_COUNTED_MONTHS
}

export function quoteBlocks(input: QuoteBlocksInput): QuoteBlocks {
  const vatPct = Math.max(0, toNumber(input.vatPct))
  const once = blockFigures("once", input.lines, input.discounts?.once, vatPct)
  const month = blockFigures("month", input.lines, input.discounts?.month, vatPct)
  const year = blockFigures("year", input.lines, input.discounts?.year, vatPct)
  const termMonths = typeof input.termMonths === "number" && Number.isInteger(input.termMonths) && input.termMonths > 0 ? input.termMonths : null
  const countedMonths = countedMonthsOf(termMonths)
  const cents = (value: number) => Math.round(value * 100)
  const contractValue = cents(once.total) + cents(month.total) * countedMonths + cents(year.total) * Math.ceil(countedMonths / 12)
  return {
    once,
    month,
    year,
    optionalCount: input.lines.filter((line) => blockOf(line) === "optional").length,
    optionalDiscountPct: discountPercentOf(input.discounts?.optional?.pct),
    hasRecurring: month.lineCount > 0 || year.lineCount > 0,
    vatPct,
    termMonths,
    countedMonths,
    subtotal: (cents(once.gross) + cents(month.gross) + cents(year.gross)) / 100,
    contractValue: contractValue / 100,
  }
}

/** A line's sum while it is being typed — the saved one comes from the server (`computeLineTotal`). */
export function previewLineTotal(line: { quantity: NumLike; unitPrice: NumLike; lineDiscountAmount?: NumLike | null; lineDiscountPct?: NumLike | null }): number {
  const gross = Math.round(toNumber(line.quantity) * toNumber(line.unitPrice) * 100)
  const amount = toCents(line.lineDiscountAmount)
  const pct = toNumber(line.lineDiscountPct)
  const off = amount > 0 ? amount : pct > 0 ? percentOf(gross, pct) : 0
  return Math.max(0, gross - off) / 100
}
