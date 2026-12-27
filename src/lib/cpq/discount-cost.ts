/**
 * The real price of a discount (owner 2026-12-27, docs/mockups/owner-money — «Давай, строй»): 10 % off a margin of 40 % asks
 * for a third more sales to earn the same. Counted from what is typed in the quote and the purchase prices of its products,
 * without VAT; shown only to who sees purchase prices, never to the customer.
 */
import { blockOf, countedMonthsOf } from "./blocks"
import { editorBlocks, lineIsComplete, quantityOf, unitPriceOf, type EditorLine, type EditorTerms } from "./editor"

export type DiscountCost =
  /** Some line has no purchase price: a margin without it would be made up. */
  | { state: "unknown"; names: string[] }
  /** What the goods bring as priced: no discount yet, or sold below their price anyway. */
  | { state: "plain" | "below"; full: number; profit: number; margin: number }
  /** `more` — by how many percent more has to be sold for the same profit; null — no volume brings it back. */
  | { state: "cut" | "gone"; full: number; off: number; before: number; profit: number; margin: number; more: number | null }

const cents = (value: number) => Math.round(value * 100) / 100

/** null — nothing to say: no priced line, or not one of them has a purchase price (the company does not keep them). */
export function discountCostOf(lines: readonly EditorLine[], terms: EditorTerms, costs: Readonly<Record<string, number>>): DiscountCost | null {
  const counted = lines.filter((line) => lineIsComplete(line) && blockOf(line) !== "optional")
  const costOf = (line: EditorLine) => (line.productId ? costs[line.productId] : undefined)
  if (!counted.some((line) => costOf(line) !== undefined)) return null
  const missing = counted.filter((line) => costOf(line) === undefined)
  if (missing.length > 0) return { state: "unknown", names: missing.map((line) => line.productName.trim()) }
  // What is paid every month or year stands for the months the quote is counted over, as in its own value.
  const months = countedMonthsOf(terms.termMonths)
  const times = { once: 1, month: months, year: Math.ceil(months / 12) }
  const blocks = editorBlocks(lines, terms)
  let full = 0, cost = 0
  for (const line of counted) {
    const of = times[blockOf(line) as keyof typeof times] * quantityOf(line)
    full += of * unitPriceOf(line)
    cost += of * costOf(line)!
  }
  const net = blocks.once.net + blocks.month.net * times.month + blocks.year.net * times.year
  if (full <= 0) return null
  const before = cents(full - cost), profit = cents(net - cost), off = cents(full - net)
  const margin = Math.round((before / full) * 100)
  if (before <= 0) return { state: "below", full: cents(full), profit: off > 0 ? profit : before, margin }
  if (off <= 0) return { state: "plain", full: cents(full), profit: before, margin }
  return { state: profit > 0 ? "cut" : "gone", full: cents(full), off, before, profit, margin, more: profit > 0 ? Math.round((before / profit - 1) * 100) : null }
}
