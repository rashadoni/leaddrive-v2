/**
 * What a return says to someone whose profile does not show sums (ERP cards 023, 040): the goods and how many of them stand, every price, debt and
 * total is gone from the answer. The sums of a return are the invoice's own, so what such a person writes loses none of them.
 */
import type { ErpRights } from "@/lib/erp/access"
import type { ReturnCard, ReturnSource } from "@/lib/erp/returns-store"
import { seesSums } from "@/lib/erp/warehouse-rights"

const NONE = "0.00"
export function seenSource(source: ReturnSource, may: ErpRights): ReturnSource {
  if (seesSums(may, source.kind)) return source
  return { ...source, debt: NONE, vatTaken: NONE, lines: source.lines.map((line) => ({ ...line, price: "0", amount: NONE, vat: NONE, total: NONE })) }
}
export function seenReturn(card: ReturnCard, may: ErpRights): ReturnCard & { sums: boolean } {
  const cost = (line: ReturnCard["lines"][number]) => (may.cost ? line : { ...line, cost: null })
  if (seesSums(may, card.kind)) return { ...card, lines: card.lines.map(cost), sums: true }
  return {
    ...card, sums: false, total: NONE, totals: { net: NONE, vat: NONE, total: NONE }, paid: NONE, left: NONE, source: seenSource(card.source, may),
    lines: card.lines.map((line) => ({ ...cost(line), price: "0", amount: NONE, vat: NONE, total: NONE, before: line.before && { price: "0", amount: NONE, vat: NONE, total: NONE } })),
  }
}
