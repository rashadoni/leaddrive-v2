/**
 * The numbers of a document of the books (ERP card 014, rules A-69, A-70, K-01, N-09): exact, as decimals are kept in
 * the database — scaled whole numbers, never a JavaScript float. The screen and the server count with the same
 * functions, so the sum the screen shows is the sum that is written.
 *
 * Quantity has three places after the point, money two; the price is entered and shown with two places (15,254237
 * becomes 15,25) and kept with six. A line's VAT is shown with four places and taken into an entry to the kopeck; the
 * line's «Всего» has two, half a kopeck rounded up (15,25 + 2,7450 = 17,9950 → 18,00).
 */

import type { VatRate } from "@/lib/erp/nomenclature"

export { VAT_RATES, type VatRate } from "@/lib/erp/nomenclature"
/** «НДС сверху» («Əlavə ƏDV») or «НДС в сумме» («ƏDV cəmi»). */
export const PRICE_MODES = ["on_top", "in_sum"] as const
export type PriceMode = (typeof PRICE_MODES)[number]

export const SCALE = { quantity: 3, price: 2, priceKept: 6, money: 2, lineVat: 4 } as const
/** The largest amount a line or a document holds: what the money columns of the books take. */
export const MAX_AMOUNT = "999999999999.99"

const POINT = /^-?\d+(?:\.\d+)?$/

/**
 * A number as people type it: «1 200,50», «15,254237», «15.25», «1.200,50». The decimal mark is a comma or a point;
 * when both are there, the last is the mark. null — not a number.
 */
export function readNumber(input: string | number): string | null {
  let text: string
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return null
    text = String(input)
    if (/e/i.test(text)) return null
  } else {
    text = input
  }
  text = text.replace(/[\s\u00a0\u202f']/g, "")
  if (!text) return null
  const comma = text.lastIndexOf(",")
  const dot = text.lastIndexOf(".")
  if (comma >= 0 && dot >= 0) {
    const mark = comma > dot ? "," : "."
    const other = mark === "," ? "." : ","
    // The other mark may only part thousands: «1.200,50», never «100,50090.5» — two numbers run into one.
    const [first, ...groups] = text.slice(0, text.lastIndexOf(mark)).split(other)
    if (!/^-?\d{1,3}$/.test(first) || !groups.every((group) => /^\d{3}$/.test(group))) return null
    text = text.split(other).join("").replace(mark, ".")
  } else if (comma >= 0) {
    if (text.split(",").length > 2) return null
    text = text.replace(",", ".")
  } else if (text.split(".").length > 2) {
    return null
  }
  if (text.startsWith(".")) text = `0${text}`
  if (text.endsWith(".")) text = text.slice(0, -1)
  return POINT.test(text) ? text : null
}

/** The number at `scale` places, half away from zero: «15.254237» at 2 → 1525n. */
export function toUnits(decimal: string, scale: number): bigint {
  const negative = decimal.startsWith("-")
  const [whole, fraction = ""] = (negative ? decimal.slice(1) : decimal).split(".")
  const kept = (fraction + "0".repeat(scale)).slice(0, scale)
  let units = BigInt(whole + kept)
  if ((fraction[scale] ?? "0") >= "5") units += 1n
  return negative ? -units : units
}

/** Scaled units back to a decimal with exactly `scale` places: 1525n at 2 → «15.25». */
export function fromUnits(units: bigint, scale: number): string {
  const negative = units < 0n
  const digits = (negative ? -units : units).toString().padStart(scale + 1, "0")
  const text = scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`
  return negative && /[1-9]/.test(digits) ? `-${text}` : text
}

/** `units` divided by `by`, half away from zero. */
function divide(units: bigint, by: bigint): bigint {
  const negative = (units < 0n) !== (by < 0n)
  const a = units < 0n ? -units : units
  const b = by < 0n ? -by : by
  let q = a / b
  if ((a % b) * 2n >= b) q += 1n
  return negative ? -q : q
}

/** Units at `from` places taken to `to` places (fewer), half away from zero. */
export function rescale(units: bigint, from: number, to: number): bigint {
  if (to >= from) return units * 10n ** BigInt(to - from)
  return divide(units, 10n ** BigInt(from - to))
}

/** «169991.5» → «169 991,50»: a space between the thousands, a comma before the fraction (rule A-69). */
export function formatFigure(decimal: string, scale: number): string {
  const fixed = fromUnits(toUnits(decimal, scale), scale)
  const negative = fixed.startsWith("-")
  const [whole, fraction] = (negative ? fixed.slice(1) : fixed).split(".")
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ")
  return `${negative ? "-" : ""}${grouped}${fraction ? `,${fraction}` : ""}`
}

export interface LineInput { quantity: string | number; price: string | number; vatRate: VatRate }
export interface LineFigures {
  quantity: string
  /** As entered and shown: two places (rule A-70). */
  price: string
  amount: string
  vatRate: VatRate
  /** Four places, as the line shows it. */
  vat: string
  /** To the kopeck, as an entry takes it. */
  vatEntry: string
  total: string
}
export type LineProblem = "quantity" | "price" | "tooBig"

const rateOf = (rate: VatRate): bigint => (rate === "18" ? 18n : 0n)

/**
 * A line of a document. «НДС сверху»: the price is without VAT, VAT = amount × rate, «Всего» = amount + VAT.
 * «НДС в сумме»: the price holds VAT, VAT = amount × rate / (100 + rate), «Всего» = amount. «0 %» and «Без НДС» carry
 * none. A quantity or a price that is not a number, or is below zero, is a problem, not a zero.
 */
export function lineFigures(input: LineInput, mode: PriceMode): LineFigures | { problem: LineProblem } {
  const quantityText = readNumber(input.quantity)
  if (quantityText === null || quantityText.startsWith("-")) return { problem: "quantity" }
  const priceText = readNumber(input.price)
  if (priceText === null || priceText.startsWith("-")) return { problem: "price" }
  const quantity = toUnits(quantityText, SCALE.quantity)
  const price = toUnits(priceText, SCALE.price)
  const amount = rescale(quantity * price, SCALE.quantity + SCALE.price, SCALE.money)
  if (amount > toUnits(MAX_AMOUNT, SCALE.money)) return { problem: "tooBig" }
  const rate = rateOf(input.vatRate)
  // amount has two places; amount × rate / 100 has four exactly.
  const vat = mode === "on_top" ? amount * rate : divide(amount * rate * 100n, 100n + rate)
  const total = mode === "on_top" ? rescale(amount * 100n + vat, SCALE.lineVat, SCALE.money) : amount
  return {
    quantity: fromUnits(quantity, SCALE.quantity),
    price: fromUnits(price, SCALE.price),
    amount: fromUnits(amount, SCALE.money),
    vatRate: input.vatRate,
    vat: fromUnits(vat, SCALE.lineVat),
    vatEntry: fromUnits(rescale(vat, SCALE.lineVat, SCALE.money), SCALE.money),
    total: fromUnits(total, SCALE.money),
  }
}

export interface DocumentTotals { amount: string; vat: string; total: string }

/** The foot of a document: the sums of its lines; VAT to the kopeck, line by line as the entries take it. */
export function documentTotals(lines: readonly Pick<LineFigures, "amount" | "vatEntry" | "total">[]): DocumentTotals {
  let amount = 0n
  let vat = 0n
  let total = 0n
  for (const line of lines) {
    amount += toUnits(line.amount, SCALE.money)
    vat += toUnits(line.vatEntry, SCALE.money)
    total += toUnits(line.total, SCALE.money)
  }
  return { amount: fromUnits(amount, SCALE.money), vat: fromUnits(vat, SCALE.money), total: fromUnits(total, SCALE.money) }
}
