/** Order, delivery and bill side by side. No database here: the same function answers the screen and the payment. */
export type BillProblem =
  /** In another currency than the order: nothing can be compared. */
  | "currency"
  | "supplier"
  /** More is billed than was ordered. */
  | "over"
  /** Billed before it has arrived — or for goods another bill has already taken. */
  | "early"
export interface BillCheck {
  problem: BillProblem | null
  /** By how much the bills up to this one are above what was ordered (`over`) or has arrived (`early`). */
  excess: number
  /** Not paid until a person says why. */
  blocked: boolean
}
export interface CheckedBill extends BillCheck { id: string; total: number; currency: string }
interface Order { currency: string; supplierId: string; ordered: number; received: number }
interface Bill { id: string; total: number; currency: string; supplierId: string | null; draft: boolean; allowed: number | null }

const cents = (value: number) => Math.round(value * 100) / 100
/** Prices of an order hold four places, a bill two: a qəpik a line is no disagreement. */
const SLACK = 0.05

/** `bills` stand in the order they came: the earlier one takes the delivery, the later one is asked about. */
export function checkBills(order: Order, bills: readonly Bill[]): Map<string, CheckedBill> {
  const out = new Map<string, CheckedBill>()
  let before = 0
  for (const bill of bills) {
    const upTo = cents(before + (bill.currency === order.currency ? bill.total : 0))
    const problem: BillProblem | null = bill.supplierId && bill.supplierId !== order.supplierId ? "supplier"
      : bill.currency !== order.currency ? "currency"
        : upTo > order.ordered + SLACK ? "over" : upTo > order.received + SLACK ? "early" : null
    const excess = problem === null ? 0 : problem === "over" ? cents(upTo - order.ordered) : problem === "early" ? cents(upTo - order.received) : bill.total
    // The word given for a smaller excess — or for goods still on their way when the sum itself has since grown — is asked again.
    const allowed = problem !== null && bill.allowed !== null && excess <= bill.allowed + SLACK
    out.set(bill.id, { id: bill.id, total: bill.total, currency: bill.currency, problem, excess, blocked: problem !== null && !allowed })
    before = upTo
  }
  return out
}
