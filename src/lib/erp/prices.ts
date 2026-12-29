/**
 * «Цены: опт и розница» (ERP card 047g; rules B-631–B-638; the owner's drawing docs/mockups/erp-prices): kinds of a sale price as the program keeps them, each worked out
 * from the retail one or from the last purchase, or set by hand; new prices from a day; what stays of a price after the goods are paid for.
 *
 * The retail price is the CRM product's own (`products.price`): the till, the labels, the deals and the quotes read it, and there is no second one. Pure, in whole
 * kopecks: the screens, the server and the tests count with this.
 */
import { fromUnits, SCALE, toUnits, type PriceMode, type VatRate } from "@/lib/erp/document-math"

export const RETAIL = "retail"
/** hand — each item has its own; retail — so many per cent below the retail one; purchase — so many above what the goods were bought for. */
export const PRICE_BASES = ["retail", "purchase", "hand"] as const
export type PriceBasis = (typeof PRICE_BASES)[number]
export const PRICE_STEPS = ["0.01", "0.05", "0.10", "0.50", "1.00"] as const
export type PriceStep = (typeof PRICE_STEPS)[number]
export const PRICE_LIMITS = { kinds: 6, name: 40, items: 2000, below: 90, above: 900, change: 90, daysAhead: 366 } as const
export interface PriceRule { basis: PriceBasis; /** «12», «7.5»: below the retail price or above the purchase. */ percent: string; step: PriceStep }
export interface PriceKind extends PriceRule { id: string; name: string }

const cents = (text: string) => toUnits(text, SCALE.price)
const price = (value: bigint) => fromUnits(value, SCALE.price)
const HUNDRED = 10_000n
const share = (percent: string) => toUnits(percent, 2)
const positive = (text: string | null | undefined): text is string => Boolean(text) && cents(text!) > 0n

/** `numerator / denominator` kopecks to the nearest step, a half goes up; a price never becomes nothing. */
function round(numerator: bigint, denominator: bigint, step: string): bigint {
  const by = cents(step), whole = (2n * numerator + denominator * by) / (2n * denominator * by)
  return (whole > 0n ? whole : 1n) * by
}
export const roundTo = (value: string, step: string): string => price(round(cents(value), 1n, step))

const VAT: Partial<Record<VatRate, bigint>> = { "18": 18n }
const vatOf = (rate: VatRate | null) => (rate ? VAT[rate] ?? 0n : 18n)

/** What the kind says of an item: null — there is nothing to count from. `purchase` is without VAT, as it is kept. */
export function byRule(rule: PriceRule, from: { retail: string | null; purchase: string | null; rate: VatRate | null; mode: PriceMode }): string | null {
  if (rule.basis === "retail") return positive(from.retail) ? price(round(cents(from.retail) * (HUNDRED - share(rule.percent)), HUNDRED, rule.step)) : null
  if (rule.basis === "purchase") return positive(from.purchase) ? price(round(cents(from.purchase) * (HUNDRED + share(rule.percent)) * (from.mode === "in_sum" ? 100n + vatOf(from.rate) : 100n), HUNDRED * 100n, rule.step)) : null
  return null
}

/** «+5 %», «−10 %»: the price of every item of a change. */
export const changedBy = (was: string, percent: string, step: string): string => price(round(cents(was) * (HUNDRED + share(percent)), HUNDRED, step))

/** The price less its VAT, when it stands inside. */
export const net = (value: string, rate: VatRate | null, mode: PriceMode): string => (mode === "in_sum" && vatOf(rate) > 0n ? price((2n * cents(value) * 100n + 100n + vatOf(rate)) / (2n * (100n + vatOf(rate)))) : value)
/** What stays of a price after the goods are paid for, below zero — a loss; null — it is not known what they were bought for. */
export function stays(value: string | null, purchase: string | null, rate: VatRate | null, mode: PriceMode): string | null {
  return positive(value) && positive(purchase) ? price(cents(net(value, rate, mode)) - cents(purchase)) : null
}

/** A purchase is dearer when it rose by a hundredth or more: kopecks of rounding are no news. */
export const rose = (was: string | null, now: string | null): boolean => positive(was) && positive(now) && cents(now) * 100n >= cents(was) * 101n
/** The price that leaves the same share as before the purchase rose. */
export const keepShare = (value: string, was: string, now: string, step: string): string => price(round(cents(value) * cents(now), cents(was), step))

export type RuleProblem = "NAME_EMPTY" | "NAME_LONG" | "PERCENT_WRONG" | "PERCENT_FAR"
const PERCENT = /^\d{1,3}(\.\d{1,2})?$/
export function kindProblem(kind: { name: string; basis: PriceBasis; percent: string }): RuleProblem | null {
  const name = kind.name.trim()
  if (!name) return "NAME_EMPTY"
  if (name.length > PRICE_LIMITS.name) return "NAME_LONG"
  if (kind.basis === "hand") return null
  if (!PERCENT.test(kind.percent)) return "PERCENT_WRONG"
  return share(kind.percent) > BigInt(kind.basis === "retail" ? PRICE_LIMITS.below : PRICE_LIMITS.above) * 100n ? "PERCENT_FAR" : null
}

const DAY = 86_400_000
const at = (day: string) => Date.parse(`${day}T00:00:00.000Z`)
export type FromProblem = "FROM_WRONG" | "FROM_PAST" | "FROM_FAR"
/** New prices begin today or later: what was sold yesterday was sold at yesterday's. */
export function fromProblem(today: string, from: string): FromProblem | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || Number.isNaN(at(from)) || new Date(at(from)).toISOString().slice(0, 10) !== from) return "FROM_WRONG"
  const ahead = Math.round((at(from) - at(today)) / DAY)
  return ahead < 0 ? "FROM_PAST" : ahead > PRICE_LIMITS.daysAhead ? "FROM_FAR" : null
}

export const PRICE_GROUPS = ["all", "rose", "loss", "none"] as const
export type PriceGroup = (typeof PRICE_GROUPS)[number]
export const isPriceGroup = (text: string): text is PriceGroup => (PRICE_GROUPS as readonly string[]).includes(text)
export interface PriceGlance { price: string | null; stays: string | null; /** What the goods were bought for when their price was last looked at; null — nothing is new. */ before: string | null }
export function inPriceGroup(one: PriceGlance, group: PriceGroup): boolean {
  if (group === "rose") return one.before !== null
  if (group === "loss") return one.stays !== null && cents(one.stays) <= 0n
  if (group === "none") return !positive(one.price)
  return true
}
