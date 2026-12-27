/**
 * What the three documents that follow an invoice say to the books (ERP card 040; rules V-01a, V-01b, V-04, V-04a, B-475, S-01a). Pure; apart from
 * `returns.ts`, which the screens read too. What the goods cost is `cost-store.ts`'s: it is asked under the locks.
 */
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"
import type { ReturnKind } from "@/lib/erp/documents"
import { BUDGET_VAT, factOf, NO_MONEY, type FactLine, type MoneyLines, type SettlementLine, type VatLine } from "@/lib/erp/money-books"
import { divideByDebt, RETURN_FORMS, type Divided } from "@/lib/erp/returns"
import { netOfTaken } from "@/lib/erp/vat-offset"

const units = (text: string) => toUnits(text, SCALE.money)
const text = (sum: bigint) => fromUnits(sum, SCALE.money)

export interface ReturnHead {
  kind: ReturnKind; id: string; legalEntityId: string; counterpartyId: string; contractId: string; date: string
  /** The invoice, and the day whose rules of accounts it was written by: the return takes its accounts. */
  sourceId: string; sourceDay: string
  vatAccount: string; restoreVat: boolean
}
/** A line without VAT and its VAT to the kopeck; of a correction — what they changed by, below zero when it is cheaper. */
export interface ReturnFactLine { itemId: string; quantity: string; vatRate: string; net: string; vat: string }

/** `split` — «Выделение НДС из дохода» on the day of the sale; `debt` — what was still to be paid of the invoice at the moment of the document. */
export function returnMoney(head: ReturnHead, lines: readonly ReturnFactLine[], asked: { split: boolean; debt: string }): MoneyLines {
  const net = lines.reduce((sum, line) => sum + units(line.net), 0n), vat = lines.reduce((sum, line) => sum + units(line.vat), 0n)
  if (lines.every((line) => units(line.net) === 0n && units(line.vat) === 0n)) return NO_MONEY
  if (head.kind === "customer_return") return fromBuyer(head, lines, { net, vat, split: asked.split, parts: divideByDebt({ vat: text(vat), total: text(net + vat) }, asked.debt) })
  if (head.kind === "supplier_return") return toSupplier(head, { net, vat, parts: divideByDebt({ vat: text(vat), total: text(net + vat) }, asked.debt) })
  // Dearer, the invoice is owed more; cheaper, what was paid over it becomes an advance.
  return corrected(head, lines, { net, vat, parts: net + vat < 0n ? divideByDebt({ vat: text(-vat), total: text(-net - vat) }, asked.debt) : null })
}

const of = (head: ReturnHead) => ({ legalEntityId: head.legalEntityId, date: head.date, itemId: "" })
const settlement = (head: ReturnHead, settlementDocumentId: string, debtKind: SettlementLine["debtKind"], sum: bigint): SettlementLine[] =>
  (sum === 0n ? [] : [{ legalEntityId: head.legalEntityId, side: RETURN_FORMS[head.kind].side, counterpartyId: head.counterpartyId, contractId: head.contractId, settlementDocumentId, debtKind, date: head.date, amount: text(sum) }])
const event = (head: ReturnHead, name: VatLine["event"], settlementDocumentId: string, net: bigint, vat: bigint): VatLine[] =>
  (net === 0n && vat === 0n ? [] : [{ legalEntityId: head.legalEntityId, side: RETURN_FORMS[head.kind].side === "customer" ? "sale" : "purchase", counterpartyId: head.counterpartyId, settlementDocumentId, event: name, date: head.date, amount: text(net), vat: text(vat) }])
/** What was paid of the invoice is paid of the document now: it leaves the one and stands on the other. */
function moved(head: ReturnHead, parts: Divided): VatLine[] {
  const name = RETURN_FORMS[head.kind].side === "customer" ? "paid" : "settled"
  const vat = units(parts.paidVat), net = units(parts.paid) - vat
  return [...event(head, name, head.sourceId, -net, -vat), ...event(head, name, head.id, net, vat)]
}

/**
 * The storno of the revenue on the day of the return (rule V-01a). Its VAT goes to the account of the incoming one and leaves 217.АВ and 521.02
 * as they are (V-01b); with no VAT split off the revenue stands with it, and the VAT is taken off the cost (S-01a). What was
 * paid is our debt to the buyer, on the return itself.
 */
function fromBuyer(head: ReturnHead, lines: readonly ReturnFactLine[], { net, vat, split, parts }: { net: bigint; vat: bigint; split: boolean; parts: Divided }): MoneyLines {
  const paid = units(parts.paid)
  const both = { contractId: head.contractId, otherContractId: head.contractId }
  const facts = lines.flatMap((line): FactLine[] => {
    const tax = units(line.vat), revenue = units(line.net) + (split ? 0n : tax)
    const own = { ...of(head), itemId: line.itemId, vatRate: line.vatRate, rulesDay: head.sourceDay }
    return [
      ...(revenue === 0n ? [] : [factOf({ ...own, kind: "sale.revenue", quantity: `-${line.quantity}`, amount: text(-revenue), settlementDocumentId: head.sourceId })]),
      ...(tax === 0n ? [] : [split
        ? factOf({ ...own, ...both, kind: "return.vat", account: head.vatAccount, amount: text(-tax), settlementDocumentId: head.sourceId, otherDocumentId: paid > 0n ? head.id : head.sourceId })
        : factOf({ ...own, kind: "return.vatExpense", account: head.vatAccount, amount: text(-tax), contractId: head.contractId, settlementDocumentId: head.id })]),
    ]
  })
  return {
    ...NO_MONEY,
    facts: [...facts, ...(paid === 0n ? [] : [factOf({ ...of(head), ...both, kind: "return.owed", rulesDay: head.sourceDay, amount: text(-paid), settlementDocumentId: head.id, otherDocumentId: head.sourceId })])],
    settlements: [...settlement(head, head.sourceId, "debt", -units(parts.open)), ...settlement(head, head.id, "advance", paid)],
    vat: [...event(head, "charged", head.sourceId, -net, -vat), ...moved(head, parts)],
  }
}

/** Through «Претензии» (rule V-04): the VAT and the unpaid part of the invoice here, the goods with their cost beside. */
function toSupplier(head: ReturnHead, { net, vat, parts }: { net: bigint; vat: bigint; parts: Divided }): MoneyLines {
  const open = units(parts.open)
  const own = { ...of(head), contractId: head.contractId, settlementDocumentId: head.sourceId, rulesDay: head.sourceDay }
  return {
    ...NO_MONEY,
    facts: [...(open === 0n ? [] : [factOf({ ...own, kind: "return.debt", amount: text(open) })]), ...(vat === 0n ? [] : [factOf({ ...own, kind: "return.supplierVat", account: head.vatAccount, amount: text(vat) })])],
    settlements: [...settlement(head, head.sourceId, "debt", -open), ...settlement(head, head.id, "advance", units(parts.paid))],
    vat: [...event(head, "charged", head.sourceId, -net, -vat), ...moved(head, parts)],
  }
}

/** The difference onto the same batch on the day of the correction, without a quantity (rule B-475). */
function corrected(head: ReturnHead, lines: readonly ReturnFactLine[], { net, vat, parts }: { net: bigint; vat: bigint; parts: Divided | null }): MoneyLines {
  const own = { ...of(head), rulesDay: head.sourceDay, settlementDocumentId: head.sourceId }
  const paid = parts ? units(parts.paid) : 0n
  const back = head.restoreVat && vat < 0n
  return {
    ...NO_MONEY,
    facts: [
      ...lines.flatMap((line): FactLine[] => [
        ...(units(line.net) === 0n ? [] : [factOf({ ...own, kind: "purchase.goods", itemId: line.itemId, layerId: head.sourceId, amount: line.net })]),
        ...(units(line.vat) === 0n ? [] : [factOf({ ...own, kind: "purchase.vat", itemId: line.itemId, amount: line.vat })]),
        ...(back && units(line.vat) !== 0n ? [factOf({ ...own, kind: "return.restore", itemId: line.itemId, account: BUDGET_VAT, contractId: head.contractId, amount: text(-units(line.vat)) })] : []),
      ]),
      ...(paid === 0n ? [] : [factOf({ ...own, kind: "return.advance", contractId: head.contractId, otherContractId: head.contractId, amount: text(paid), settlementDocumentId: head.id, otherDocumentId: head.sourceId })]),
    ],
    settlements: [...settlement(head, head.sourceId, "debt", net + vat + paid), ...settlement(head, head.id, "advance", paid)],
    vat: [...event(head, "charged", head.sourceId, net, vat), ...(back ? event(head, "recognized", head.sourceId, -units(netOfTaken(text(-vat))), vat) : []), ...(parts ? moved(head, parts) : [])],
  }
}
