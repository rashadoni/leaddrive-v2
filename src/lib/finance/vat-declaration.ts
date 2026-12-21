/**
 * A month's VAT (ƏDV) declaration, line by line of the State Tax Service's 2026 form and its filling rules (order of
 * 03.04.2026 № 2617140100317700; what was read and where — docs/module-plans/vat.md).
 *
 * Pure: the caller says what was invoiced, received and paid; nothing is read or written here. It never guesses — what
 * only a person can answer is a question, what this version does not calculate is a blocker, and with either of them the
 * sum is not `ready`.
 *
 * Money is whole qəpik. «Net» is without VAT.
 */

export type VatKind = "goods" | "services"

/** An incoming e-qaimə with VAT at 18 %. */
export interface VatPurchase {
  id: string
  /** `accepted` — approved on the portal; `awaiting` — not yet; `void` — cancelled. */
  state: "accepted" | "awaiting" | "void"
  /** The VAT in the invoice. */
  vat: number
  /** VAT on the part returned to the supplier or taken off the price, all months. */
  returnedVat?: number
  /** VAT of this invoice already set off in earlier declarations, less what was restored since. */
  offsetBefore: number
  /** VAT paid for it through the deposit account up to the end of the month, all months. */
  vatPaid: number
  /** The price paid without cash up to the end of the month, net; null when it is not known. */
  netPaid?: number | null
}

/** A sale handed over in the month. */
export interface VatSupply {
  id: string
  kind: VatKind
  net: number
  /** The part of it paid for earlier, as an advance, net. */
  fromAdvance?: number
}

/** Money received from a customer in the month. */
export interface VatReceipt {
  id: string
  kind: VatKind
  net: number
  /** `debt` — for what was handed over; `advance` — before it; `unexplained` — nobody has said yet. */
  for: "debt" | "advance" | "unexplained"
}

/** What a customer returned, or a price that went down, this month (Tax Code 163.1). */
export interface VatSaleReduction {
  id: string
  net: number
  /** The part of it the customer had paid. */
  netPaid: number
}

/** Turnover this version does not calculate: its lines change the offset itself. */
export type VatUnsupported =
  | "import" | "zero_rated" | "exempt" | "nonresident" | "private_use"
  /** Kinds of e-qaimə the rules read so far do not explain (an advance invoice, a resale…), money in another currency. */
  | "other_kind" | "return_unclear" | "foreign_currency"

export interface VatMonth {
  purchases: readonly VatPurchase[]
  /** VAT paid through the deposit account that names no invoice. */
  unlinkedPayments?: readonly { id: string; vat: number }[]
  supplies: readonly VatSupply[]
  receipts: readonly VatReceipt[]
  saleReductions?: readonly VatSaleReduction[]
  /** Customers' debt at the start of the month, net (line 307.1). */
  debtBefore: number
  /** The end of the month in the previous declaration; null when there is none to compare with. */
  declaredDebtBefore?: number | null
  unsupported?: readonly VatUnsupported[]
}

export type VatIssue =
  | { level: "question"; code: "payment_unlinked" | "invoice_awaiting" | "receipt_unexplained"; id: string; vat: number }
  | { level: "blocker"; code: "paid_over_invoice" | "return_unpaid"; id: string; vat: number }
  | { level: "blocker"; code: "advance_over_supply"; id: string }
  | { level: "blocker"; code: "debt_differs_from_declared" | "debt_negative"; difference: number }
  | { level: "blocker"; code: "unsupported"; what: VatUnsupported }

/** What happens to one incoming invoice this month. */
export interface VatPurchaseResult {
  id: string
  /** Set off now (into line 308). */
  offset: number
  /** Set off before and taken back now (into line 324). */
  restored: number
  /** VAT still to be set off, once it is paid or approved. */
  left: number
  state: "full" | "part" | "unpaid" | "awaiting" | "void"
}

/** The lines of the form, by their own numbers. */
export interface VatLines {
  /** 301.1.1.7 other goods, 301.1.1.8 advances for goods, 301.1.2.6 other services, 301.1.2.7 advances for services. */
  "301.1.1.7": { supplied: number; received: number }
  "301.1.1.8": { supplied: number; received: number }
  "301.1.2.6": { supplied: number; received: number }
  "301.1.2.7": { supplied: number; received: number }
  "301": { supplied: number; received: number; vat: number }
  "307.1": { before: number; arisen: number; settled: number; after: number }
  "308": { paid: number; vat: number }
  "317": { vat: number }
  "319.1": { turnover: number; paid: number; vat: number }
  "324": { paid: number; vat: number }
  "326": { vat: number }
  "327": { vat: number }
}

export interface VatDeclaration {
  lines: VatLines
  purchases: VatPurchaseResult[]
  issues: VatIssue[]
  /** No question is open and nothing unsupported is in the month. */
  ready: boolean
}

/** 18 % of a net sum, to the qəpik. */
export const vatOfNet = (net: number): number => Math.floor((net * 18 + 50) / 100)
/** The net sum a VAT of 18 % was taken from, to the qəpik. */
export const netOfVat = (vat: number): number => Math.floor((vat * 100 + 9) / 18)

const sum = <T,>(rows: readonly T[], of: (row: T) => number): number => rows.reduce((total, row) => total + of(row), 0)

/**
 * One invoice. Set off is what was paid, never what was invoiced: line 308 is «the sum paid without cash», so half of the
 * VAT paid is half set off, and the rest waits for its month. An invoice cancelled or returned after it was set off gives
 * the VAT back in the month that happened; the earlier declaration stays as it was (line 324).
 */
export function purchaseOffset(purchase: VatPurchase): VatPurchaseResult {
  const { id, state, offsetBefore } = purchase
  const valid = state === "void" ? 0 : Math.max(0, purchase.vat - (purchase.returnedVat ?? 0))
  const restored = Math.max(0, offsetBefore - valid)
  const kept = offsetBefore - restored
  if (state === "void") return { id, offset: 0, restored, left: 0, state: "void" }

  // Article 175.1 asks for both: the price paid without cash and its VAT through the deposit account.
  const byPrice = purchase.netPaid == null ? Infinity : vatOfNet(purchase.netPaid)
  const payable = Math.max(0, Math.min(valid, purchase.vatPaid, byPrice) - kept)
  if (state === "awaiting") return { id, offset: 0, restored, left: valid - kept, state: "awaiting" }
  const left = valid - kept - payable
  return { id, offset: payable, restored, left, state: left === 0 ? "full" : kept + payable > 0 ? "part" : "unpaid" }
}

export function vatDeclaration(month: VatMonth): VatDeclaration {
  const issues: VatIssue[] = []
  const reductions = month.saleReductions ?? []

  const purchases = month.purchases.map(purchaseOffset)
  month.purchases.forEach((purchase) => {
    if (purchase.state === "awaiting" && purchase.vatPaid > purchase.offsetBefore) {
      issues.push({ level: "question", code: "invoice_awaiting", id: purchase.id, vat: purchase.vatPaid - purchase.offsetBefore })
    }
    const over = purchase.vatPaid - purchase.vat
    if (over > 0) issues.push({ level: "blocker", code: "paid_over_invoice", id: purchase.id, vat: over })
  })
  for (const payment of month.unlinkedPayments ?? []) {
    issues.push({ level: "question", code: "payment_unlinked", id: payment.id, vat: payment.vat })
  }
  for (const receipt of month.receipts) {
    if (receipt.for === "unexplained") {
      issues.push({ level: "question", code: "receipt_unexplained", id: receipt.id, vat: vatOfNet(receipt.net) })
    }
  }
  for (const supply of month.supplies) {
    if ((supply.fromAdvance ?? 0) > supply.net) issues.push({ level: "blocker", code: "advance_over_supply", id: supply.id })
  }
  for (const reduction of reductions) {
    // How a return of something not paid for closes the customer's debt, the rules do not say.
    if (reduction.netPaid !== reduction.net) {
      issues.push({ level: "blocker", code: "return_unpaid", id: reduction.id, vat: vatOfNet(reduction.net - reduction.netPaid) })
    }
  }
  for (const what of month.unsupported ?? []) issues.push({ level: "blocker", code: "unsupported", what })

  // ─── Sales. VAT arises on the money received, not on the invoice; a sale already paid for as an advance is not a debt.
  const covered = (kind: VatKind) => sum(month.supplies.filter((s) => s.kind === kind), (s) => s.fromAdvance ?? 0)
  const supplied = (kind: VatKind) => sum(month.supplies.filter((s) => s.kind === kind), (s) => s.net) - covered(kind)
  const received = (kind: VatKind, why: VatReceipt["for"]) =>
    sum(month.receipts.filter((r) => r.kind === kind && r.for === why), (r) => r.net)

  const goods = { supplied: supplied("goods"), received: received("goods", "debt") }
  const goodsAdvance = { supplied: covered("goods"), received: received("goods", "advance") }
  const services = { supplied: supplied("services"), received: received("services", "debt") }
  const servicesAdvance = { supplied: covered("services"), received: received("services", "advance") }
  const parts = [goods, goodsAdvance, services, servicesAdvance]
  const totalReceived = sum(parts, (p) => p.received)
  const line301 = { supplied: sum(parts, (p) => p.supplied), received: totalReceived, vat: vatOfNet(totalReceived) }

  // ─── Customers' debt. «Arisen» is everything handed over in the month, what was paid for within it included.
  const arisen = goods.supplied + services.supplied
  const settled = goods.received + services.received
  const after = month.debtBefore + arisen - settled
  if (month.declaredDebtBefore != null && month.declaredDebtBefore !== month.debtBefore) {
    issues.push({ level: "blocker", code: "debt_differs_from_declared", difference: month.debtBefore - month.declaredDebtBefore })
  }
  if (after < 0) issues.push({ level: "blocker", code: "debt_negative", difference: after })

  // ─── Set off, taken back, and what is left for the budget.
  const offset = sum(purchases, (p) => p.offset)
  const restored = sum(purchases, (p) => p.restored)
  const reducedPaid = sum(reductions, (r) => r.netPaid)
  const reducedVat = vatOfNet(reducedPaid)
  const balance = line301.vat + restored - offset - reducedVat

  return {
    lines: {
      "301.1.1.7": goods,
      "301.1.1.8": goodsAdvance,
      "301.1.2.6": services,
      "301.1.2.7": servicesAdvance,
      "301": line301,
      "307.1": { before: month.debtBefore, arisen, settled, after },
      "308": { paid: netOfVat(offset), vat: offset },
      "317": { vat: offset },
      "319.1": { turnover: sum(reductions, (r) => r.net), paid: reducedPaid, vat: reducedVat },
      "324": { paid: netOfVat(restored), vat: restored },
      "326": { vat: Math.max(0, balance) },
      "327": { vat: Math.max(0, -balance) },
    },
    purchases,
    issues,
    ready: issues.length === 0,
  }
}
