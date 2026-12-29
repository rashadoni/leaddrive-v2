/**
 * The books of money of a posting (ERP cards 024–027; rules R-01, P-01, P-02, C-01, C-01a, C-03, D-1.2, D-4.3, D-4.4, B-501a): the facts
 * — what happened, with an account only where the document or the policy names it —, the debt by counterparty, contract and settlement document, the VAT of the supplier's invoice, and
 * the value of the goods by batch, and the entries an «Операция» writes by hand. They are written and taken back together with the quantities (posting-store.ts), only
 * ever added to; the database holds that they agree (migrations 20270323090000–20270327090000).
 */
import { Prisma } from "@prisma/client"
import { divideByAdvances, type StandingAdvance, type StandingVat, type TakenAdvance } from "@/lib/erp/advance-offset"
import { SCALE, fromUnits, toUnits, type VatRate } from "@/lib/erp/document-math"
import { RATE_OF_KIND, vatInside, type VatKind } from "@/lib/erp/payments"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

export type FactKind = "purchase.goods" | "purchase.service" | "purchase.vat" | "sale.revenue" | "sale.vat" | "sale.cost" | "transfer.goods" | "surplus.goods" | "opening.goods" | "writeoff.cost" | "requisition.cost"
  // Money (card 033): what was paid and what came, by whose debt or advance it was, between our own places, and the VAT it makes due.
  | "payment.supplier" | "payment.supplierAdvance" | "payment.customer" | "payment.customerAdvance" | "payment.expense"
  | "receipt.customer" | "receipt.customerAdvance" | "receipt.supplier" | "receipt.supplierAdvance" | "receipt.income" | "transfer.money" | "vat.due"
  // The advance an invoice takes, the VAT of a buyer's advance it brings back, and the VAT that comes out of the budget with money given back (card 035).
  | "advance.customer" | "advance.supplier" | "advance.vat" | "vat.back"
  // «Корректировка долга» (card 036): an advance set against a debt, two debts that meet, a debt written off.
  | "adjust.advance" | "adjust.advanceOut" | "adjust.debts" | "adjust.writeoff"
  // «Взаимозачет НДС» (card 039): the paid VAT of a supplier's invoice off the account it waits on; `itemId` — goods of that account.
  // `vat.restore` — taken once, it comes back: the goods of the invoice went back since (card 040, rule V-04).
  | "vat.offset" | "vat.restore"
  // «Списание НДС» (card 040a): the VAT of a receipt that will not be taken, off its account and onto the costs; `placeAccount` — the account it leaves.
  | "vat.writeoff"
  // What follows an invoice (card 040): of a buyer's return — its VAT and the money we owe him; of a return to a supplier — the goods through
  // «Претензии», their VAT, the debt that falls and the difference with the cost; of a correction — the advance and the VAT back in the budget.
  | "return.vat" | "return.vatExpense" | "return.owed" | "return.cost" | "return.supplierVat" | "return.debt" | "return.difference" | "return.advance" | "return.restore"
  // «Ввод остатков» (card 042): what there was on the day the books begin, each against «Вспомогательный счёт» 000; the goods have been here since card 026.
  | "opening.supplier" | "opening.supplierAdvance" | "opening.customer" | "opening.customerAdvance" | "opening.inputVat" | "opening.splitVat" | "opening.money" | "opening.budget" | "opening.budgetOver"
  // «Отчёт производства за смену» (card 047a, rule B-496): what was made — at the planned sum, the materials that went into it, and what came back, with a minus.
  | "production.output" | "production.material" | "production.waste"
  // «Оборудование» (card 047h): a thing off the warehouse and into the books, or back when it is to be sold; one that was there before the books, with its
  // wear; the wear of a month; what was worn and what was not when it leaves. `otherDocumentId` — the thing, `placeAccount` — the account on the credit.
  | "asset.taken" | "asset.back" | "asset.opening" | "asset.openingWear" | "asset.wear" | "asset.wearOff" | "asset.rest"
  // Money given to an employee (card 047i): what he got and brought back, and what his report says — the goods, their VAT and the costs it goes to at once, what he
  // spent, the debt of ours he paid. `otherDocumentId` — the person, his account — `account`, or `placeAccount` where the other side is the document's own too.
  | "customs.cost" | "customs.vat" | "customs.vatTaken"
  | "payment.accountable" | "receipt.accountable" | "accountable.goods" | "accountable.vat" | "accountable.vatLost" | "accountable.expense" | "accountable.supplier" | "accountable.supplierAdvance"
  // Foreign currency (card 047j): what a new rate makes of our money, of a debt and of an advance — in manats alone —, and currency bought or sold: out of one
  // place, into the other, and what the bank's own rate gave or took. `placeAccount` — the account of the income or of the expense, where the other side is a debt.
  | "rate.moneyUp" | "rate.moneyDown" | "rate.debtUp" | "rate.debtDown" | "rate.advanceUp" | "rate.advanceDown" | "exchange.out" | "exchange.in" | "exchange.gain" | "exchange.loss"
/** Of a line in foreign currency: which, and how much of it; left out — manats. `amount` is always in manats. */
export interface InCurrency { currency?: string; currencyAmount?: string }
/**
 * `layerId`, `quantity` — of a cost: the batch it left and how much of it (rule B-508). `account` — the one the document
 * itself or the policy of its month names, with its article; "" — the rules of accounts say it, or nobody has yet.
 * `rulesDay` — the day whose rules those are, of the storno of a document; "" — the day of the fact.
 */
export interface FactLine extends InCurrency { legalEntityId: string; kind: FactKind; date: string; itemId: string; layerId: string; account: string; costItemId: string; vatRate: string; rulesDay: string; quantity: string; amount: string
  /** Of money: our place it left or came to and the account named for it, the other place of a transfer, what it was paid under and for, the article. */
  placeId: string; placeAccount: string; otherPlaceId: string; contractId: string; settlementDocumentId: string; cashFlowItemId: string
  /** Of a correction of debts and of a return: the settlement of its second side. */
  otherContractId: string; otherDocumentId: string
  /** Of the workshop's costs: the group they are gathered by, and the product a material went into, "" — all of the group (rule B-493). */
  itemGroupId: string; madeItemId: string
}
export const factOf = (fact: Pick<FactLine, "legalEntityId" | "kind" | "date" | "itemId" | "amount"> & Partial<FactLine>): FactLine => ({ layerId: "", account: "", costItemId: "", vatRate: "", rulesDay: "", quantity: "0", placeId: "", placeAccount: "", otherPlaceId: "", contractId: "", settlementDocumentId: "", cashFlowItemId: "", otherContractId: "", otherDocumentId: "", itemGroupId: "", madeItemId: "", ...fact })
export interface SettlementLine extends InCurrency {
  legalEntityId: string; side: "supplier" | "customer"; counterpartyId: string; contractId: string
  /** The document the debt stands on: the invoice itself. */
  settlementDocumentId: string
  debtKind: "debt" | "advance"; date: string; amount: string
}
export interface VatLine {
  legalEntityId: string; side: "purchase" | "sale"; counterpartyId: string; settlementDocumentId: string
  /**
   * «Начислено» — by the invoice. «Оплачено» of a sale — with the customer, cost and VAT apart; of a purchase — for the offset, by the sum
   * of the payment. `settled` — the same payment with the supplier, by its «Сумма НДС» (rule D-26v). `recognized` — in the budget. `written` — off to the costs (rule P-14a).
   * `claimed` — the VAT of an invoice of the days before the books that is still to be taken (rule A-83): its debt says «charged», the balance of the VAT this.
   */
  event: "charged" | "paid" | "settled" | "recognized" | "written" | "claimed"; date: string
  /** Without VAT. */
  amount: string; vat: string
}
/** What came to our bank account or left it (card 032); "" — the cash desk. */
export interface CashLine extends InCurrency { legalEntityId: string; bankAccountId: string; date: string; direction: "in" | "out"; amount: string }
/** What came to a batch or left it: the batch is the document that brought the goods, "" — there was none to take from. */
export interface ValueLine { legalEntityId: string; itemId: string; layerId: string; date: string; direction: "in" | "out"; quantity: string; amount: string }
/**
 * An entry of «Операция» (card 027) or of the result of a month (card 047l): `rowNo` — its line in the document, "" — a side left empty against an off-balance
 * account; the analytics as `aboutKey` writes them (operations.ts).
 */
export interface EntryLine { legalEntityId: string; date: string; rowNo: string; /** Written by hand, or by the closing of a month (card 047l). */ manual: "true" | "false"; debit: string; credit: string; debitAbout: string; creditAbout: string; content: string; debitQuantity: string; creditQuantity: string; amount: string }
export interface MoneyLines { facts: FactLine[]; settlements: SettlementLine[]; vat: VatLine[]; value: ValueLine[]; entries: EntryLine[]; cash: CashLine[] }
export const NO_MONEY: MoneyLines = { facts: [], settlements: [], vat: [], value: [], entries: [], cash: [] }
/** One posting's money from two hands: what the document says and what its goods cost. */
export const withCost = (money: MoneyLines, cost: Pick<MoneyLines, "facts" | "value">): MoneyLines => ({ ...money, facts: [...money.facts, ...cost.facts], value: [...money.value, ...cost.value] })

/** The part of an invoice an advance of the bank has closed is paid for the offset, by the sum and the rate of the money alone (rules P-12, D-26v). */
export function paidByAdvance(of: Pick<VatLine, "legalEntityId" | "counterpartyId" | "date">, invoiceId: string, taken: readonly { amount: string; bankRate?: VatRate | null }[]): VatLine[] {
  return taken.flatMap(({ amount, bankRate }): VatLine[] => {
    if (!bankRate) return []
    const vat = vatInside(amount, bankRate)
    return [{ legalEntityId: of.legalEntityId, side: "purchase", counterpartyId: of.counterpartyId, settlementDocumentId: invoiceId, event: "paid", date: of.date, amount: fromUnits(toUnits(amount, SCALE.money) - toUnits(vat, SCALE.money), SCALE.money), vat }]
  })
}

/** What an invoice finds on the earlier payments at its own moment (card 035): the advances it takes, and the cost and VAT that stand on them. */
export interface AdvancesTaken { taken: readonly TakenAdvance[]; vat: readonly StandingVat[] }
const NO_ADVANCES: AdvancesTaken = { taken: [], vat: [] }
type InvoiceHead = { id: string; legalEntityId: string; counterpartyId: string; contractId: string; date: string }
const sumOf = (rows: readonly string[]) => rows.reduce((sum, one) => sum + toUnits(one, SCALE.money), 0n)
/** The entries and the settlements of an offset: the advance falls, and the debt of the invoice with it (rule R-03). */
function offsetOf(head: InvoiceHead, side: "supplier" | "customer", taken: readonly TakenAdvance[]): Pick<MoneyLines, "facts" | "settlements"> {
  const { legalEntityId, counterpartyId, contractId, date } = head
  const line = (settlementDocumentId: string, debtKind: SettlementLine["debtKind"], amount: string): SettlementLine => ({ legalEntityId, side, counterpartyId, contractId, settlementDocumentId, debtKind, date, amount: `-${amount}` })
  return {
    facts: taken.map((one) => factOf({ legalEntityId, kind: `advance.${side}`, date, itemId: "", amount: one.amount, contractId, settlementDocumentId: one.documentId })),
    settlements: taken.flatMap((one) => [line(one.documentId, "advance", one.amount), line(head.id, "debt", one.amount)]),
  }
}

/**
 * What a posted «Поступление» says: each item's goods and VAT, the debt with VAT in one sum, «начислено» of the invoice, the advance it takes.
 * A service is no goods: it goes to the account of its line, and its VAT to the account of services (rule CH-09).
 */
export function purchaseMoney(
  head: InvoiceHead,
  lines: readonly { itemId: string; /** With VAT. */ total: string; /** To the kopeck. */ vatEntry: string; /** «Счёт затрат» of a service and its article. */ cost?: { account: string; costItemId: string } }[],
  advances: AdvancesTaken = NO_ADVANCES,
  /** «ƏDV dəyərə daxil» (rule A-13): the goods take the whole sum and nothing waits for the offset; the settlements still know the VAT the supplier asked for. */
  vatInCost = false,
): MoneyLines {
  const { legalEntityId, counterpartyId, date } = head
  let goods = 0n
  let vat = 0n
  const facts = lines.flatMap((line): FactLine[] => {
    const tax = toUnits(line.vatEntry, SCALE.money)
    const net = toUnits(line.total, SCALE.money) - tax
    goods += net
    vat += tax
    const fact = (kind: FactKind, units: bigint, more: Partial<FactLine> = {}): FactLine[] => (units === 0n ? [] : [factOf({ legalEntityId, kind, date, itemId: line.itemId, amount: fromUnits(units, SCALE.money), ...more })])
    const cost = vatInCost ? net + tax : net
    return [...(line.cost ? fact("purchase.service", cost, line.cost) : fact("purchase.goods", cost)), ...(vatInCost ? [] : fact("purchase.vat", tax))]
  })
  // A receipt written without prices has goods and no debt yet: the accountant puts the prices, and the books follow.
  if (goods + vat === 0n) return NO_MONEY
  const offset = offsetOf(head, "supplier", advances.taken)
  // «Начислено» of a supplier's invoice stands on it whole (rule P-02); what was settled ahead moves from the payment onto the invoice.
  const moved = divideByAdvances(fromUnits(goods, SCALE.money), fromUnits(vat, SCALE.money), advances.vat).onAdvances
  const movedNet = sumOf(moved.map((one) => one.net)), movedVat = sumOf(moved.map((one) => one.vat))
  const settled = (settlementDocumentId: string, amount: bigint, tax: bigint): VatLine => ({ legalEntityId, side: "purchase", counterpartyId, settlementDocumentId, event: "settled", date, amount: fromUnits(amount, SCALE.money), vat: fromUnits(tax, SCALE.money) })
  return {
    ...NO_MONEY, facts: [...facts, ...offset.facts],
    settlements: [...offset.settlements, { legalEntityId, side: "supplier", counterpartyId, contractId: head.contractId, settlementDocumentId: head.id, debtKind: "debt", date, amount: fromUnits(goods + vat, SCALE.money) }],
    vat: [{ legalEntityId, side: "purchase", counterpartyId, settlementDocumentId: head.id, event: "charged", date, amount: fromUnits(vatInCost ? goods + vat : goods, SCALE.money), vat: fromUnits(vatInCost ? 0n : vat, SCALE.money) },
      ...moved.map((one) => settled(one.documentId, -toUnits(one.net, SCALE.money), -toUnits(one.vat, SCALE.money))), settled(head.id, vatInCost ? movedNet + movedVat : movedNet, vatInCost ? 0n : movedVat),
      ...(vatInCost ? [] : paidByAdvance(head, head.id, advances.taken))],
  }
}

/**
 * Customs and carriage (card 047k): the sums lie on the batches of the invoice they were paid for. A carrier is a supplier like any other: his VAT is that of a service and waits to be paid.
 * What is paid at the border is owed on 538.01, where everything between us and the customs runs under one contract, and its VAT is off the budget the same moment: the register of invoices
 * hears of a sum without VAT.
 */
export function landedMoney(head: InvoiceHead & { sourceId: string; /** Its VAT is in the sums of the goods already (rule A-13). */ vatInCost?: boolean; /** Paid at the border: the accounts of the debt and of its VAT. */ border: { account: string; vatAccount: string } | null }, goods: readonly { itemId: string; amount: string }[], vat: string, advances: AdvancesTaken = NO_ADVANCES): MoneyLines {
  const { legalEntityId, counterpartyId, date, border } = head
  const cost = sumOf(goods.map((one) => one.amount)), tax = toUnits(vat, SCALE.money)
  if (cost + tax === 0n) return NO_MONEY
  const of = { legalEntityId, date }
  const own = border ? { account: border.account } : {}
  const facts: FactLine[] = goods.filter((one) => toUnits(one.amount, SCALE.money) !== 0n).map((one) => factOf({ ...of, ...own, kind: border ? "customs.cost" : "purchase.goods", itemId: one.itemId, layerId: head.sourceId, amount: one.amount }))
  if (tax !== 0n && !border) facts.push(factOf({ ...of, kind: "purchase.vat", itemId: "", amount: vat }))
  if (tax !== 0n && border) facts.push(factOf({ ...of, ...own, kind: "customs.vat", itemId: "", placeAccount: border.vatAccount, amount: vat }), factOf({ ...of, kind: "customs.vatTaken", itemId: "", account: BUDGET_VAT, placeAccount: border.vatAccount, amount: vat }))
  const offset = offsetOf(head, "supplier", advances.taken)
  const charged = border ? { net: cost + tax, vat: 0n } : { net: cost, vat: tax }
  const moved = divideByAdvances(fromUnits(charged.net, SCALE.money), fromUnits(charged.vat, SCALE.money), advances.vat).onAdvances
  const line = (settlementDocumentId: string, event: VatLine["event"], amount: bigint, part: bigint): VatLine => ({ legalEntityId, side: "purchase", counterpartyId, settlementDocumentId, event, date, amount: fromUnits(amount, SCALE.money), vat: fromUnits(part, SCALE.money) })
  return {
    ...NO_MONEY, facts: [...facts, ...offset.facts],
    settlements: [...offset.settlements, { legalEntityId, side: "supplier", counterpartyId, contractId: head.contractId, settlementDocumentId: head.id, debtKind: "debt", date, amount: fromUnits(cost + tax, SCALE.money) }],
    vat: [line(head.id, "charged", charged.net, charged.vat), ...moved.map((one) => line(one.documentId, "settled", -toUnits(one.net, SCALE.money), -toUnits(one.vat, SCALE.money))), line(head.id, "settled", sumOf(moved.map((one) => one.net)), sumOf(moved.map((one) => one.vat))),
      ...(head.vatInCost ? [] : paidByAdvance(head, head.id, advances.taken))],
  }
}

/**
 * Customs and carriage (card 047k): the sums lie on the batches of the invoice they were paid for. A carrier is a supplier like any other: his VAT is that of a service and waits to be paid.
 * What is paid at the border is owed on 538.01, where everything between us and the customs runs under one contract, and its VAT is off the budget the same moment: the register of invoices
 * hears of a sum without VAT.
 */
export function landedMoney(head: InvoiceHead & { sourceId: string; /** Paid at the border: the accounts of the debt and of its VAT. */ border: { account: string; vatAccount: string } | null }, goods: readonly { itemId: string; amount: string }[], vat: string, advances: AdvancesTaken = NO_ADVANCES): MoneyLines {
  const { legalEntityId, counterpartyId, date, border } = head
  const cost = sumOf(goods.map((one) => one.amount)), tax = toUnits(vat, SCALE.money)
  if (cost + tax === 0n) return NO_MONEY
  const of = { legalEntityId, date }
  const own = border ? { account: border.account } : {}
  const facts: FactLine[] = goods.filter((one) => toUnits(one.amount, SCALE.money) !== 0n).map((one) => factOf({ ...of, ...own, kind: border ? "customs.cost" : "purchase.goods", itemId: one.itemId, layerId: head.sourceId, amount: one.amount }))
  if (tax !== 0n && !border) facts.push(factOf({ ...of, kind: "purchase.vat", itemId: "", amount: vat }))
  if (tax !== 0n && border) facts.push(factOf({ ...of, ...own, kind: "customs.vat", itemId: "", placeAccount: border.vatAccount, amount: vat }), factOf({ ...of, kind: "customs.vatTaken", itemId: "", account: BUDGET_VAT, placeAccount: border.vatAccount, amount: vat }))
  const offset = offsetOf(head, "supplier", advances.taken)
  const charged = border ? { net: cost + tax, vat: 0n } : { net: cost, vat: tax }
  const moved = divideByAdvances(fromUnits(charged.net, SCALE.money), fromUnits(charged.vat, SCALE.money), advances.vat).onAdvances
  const line = (settlementDocumentId: string, event: VatLine["event"], amount: bigint, part: bigint): VatLine => ({ legalEntityId, side: "purchase", counterpartyId, settlementDocumentId, event, date, amount: fromUnits(amount, SCALE.money), vat: fromUnits(part, SCALE.money) })
  return {
    ...NO_MONEY, facts: [...facts, ...offset.facts],
    settlements: [...offset.settlements, { legalEntityId, side: "supplier", counterpartyId, contractId: head.contractId, settlementDocumentId: head.id, debtKind: "debt", date, amount: fromUnits(cost + tax, SCALE.money) }],
    vat: [line(head.id, "charged", charged.net, charged.vat), ...moved.map((one) => line(one.documentId, "settled", -toUnits(one.net, SCALE.money), -toUnits(one.vat, SCALE.money))), line(head.id, "settled", sumOf(moved.map((one) => one.net)), sumOf(moved.map((one) => one.vat))),
      ...paidByAdvance(head, head.id, advances.taken)],
  }
}

/** «Выделение НДС из дохода» of the policy of the sale's month (rules A-22, A-22b), `account` — where the VAT waits for the payment. */
export interface SaleVatMode { split: boolean; account: string }
/** «Əlavə dəyər vergisi»: where the VAT of a sale goes the same day when it is not split off (rule C-01a). */
export const BUDGET_VAT = "521.02"
/** The other side of an opening stock (rule A-86). */
export const OPENING_ACCOUNT = "000"

/**
 * What a posted «Реализация» says besides the cost: the revenue by item and rate, its VAT, the customer's debt, «начислено».
 * Split off, the revenue stands without VAT and the VAT waits on its account (rule C-01); not split, the revenue stands
 * with VAT, the VAT once more on 521.02, and it is recognized the day of the sale (rule C-01a) — as the program does.
 * Taking an advance, the sale brings back the whole VAT of that advance and leaves on itself the rest of its own (rules R-03,
 * C-06): where the advance had more VAT than the invoice, the debt of the invoice grows by the difference, as in the program.
 */
export function saleMoney(
  head: InvoiceHead,
  lines: readonly { itemId: string; quantity: string; vatRate: string; /** With VAT. */ total: string; /** To the kopeck. */ vatEntry: string }[],
  mode: SaleVatMode,
  advances: AdvancesTaken = NO_ADVANCES,
): MoneyLines {
  const { legalEntityId, counterpartyId, date } = head
  /** The VAT of the advances, brought back: so much less of its own is left to the invoice. */
  const back = mode.split ? advances.taken.filter((one) => toUnits(one.vat, SCALE.money) > 0n) : []
  let covered = sumOf(back.map((one) => one.vat))
  let net = 0n
  let vat = 0n
  const facts = lines.flatMap((line): FactLine[] => {
    const total = toUnits(line.total, SCALE.money)
    const tax = toUnits(line.vatEntry, SCALE.money)
    net += total - tax
    vat += tax
    const taken = covered < tax ? covered : tax
    covered -= taken
    const of = { legalEntityId, date, itemId: line.itemId, vatRate: line.vatRate }
    return [
      ...(total === 0n ? [] : [factOf({ ...of, kind: "sale.revenue", quantity: line.quantity, amount: fromUnits(mode.split ? total - tax : total, SCALE.money) })]),
      ...(tax === taken ? [] : [factOf({ ...of, kind: "sale.vat", account: mode.split ? mode.account : BUDGET_VAT, amount: fromUnits(tax - taken, SCALE.money) })]),
    ]
  })
  if (net + vat === 0n) return NO_MONEY
  const event = (name: VatLine["event"], settlementDocumentId: string, one: { net: string; vat: string }): VatLine => ({ legalEntityId, side: "sale", counterpartyId, settlementDocumentId, event: name, date, amount: one.net, vat: one.vat })
  const whole = { net: fromUnits(net, SCALE.money), vat: fromUnits(vat, SCALE.money) }
  const { onAdvances, own } = divideByAdvances(whole.net, whole.vat, advances.vat)
  const offset = offsetOf(head, "customer", advances.taken)
  const more = mode.split ? sumOf(back.map((one) => one.vat)) : 0n
  return {
    ...NO_MONEY,
    facts: [...facts, ...offset.facts, ...back.map((one) => factOf({ legalEntityId, kind: "advance.vat", date, itemId: "", amount: one.vat, contractId: head.contractId, settlementDocumentId: one.documentId }))],
    settlements: [...offset.settlements, { legalEntityId, side: "customer", counterpartyId, contractId: head.contractId, settlementDocumentId: head.id, debtKind: "debt", date, amount: fromUnits(net + (more > vat ? more : vat), SCALE.money) }],
    // By the documents of settlement (rule C-03): the part closed ahead stands on the payment, the rest on the invoice.
    vat: [...onAdvances.map((one) => event("charged", one.documentId, one)), event("charged", head.id, own), ...(mode.split ? [] : [event("recognized", head.id, whole)])],
  }
}

// One shape for the five: which columns name a line, which ones are its sums.

interface Sum<L> { name: keyof L & string; scale: number }
interface Book<L> { table: string; keys: readonly (keyof L & string)[]; sums: readonly Sum<L>[] }
const AMOUNT = { name: "amount", scale: SCALE.money } as const
const QUANTITY = { name: "quantity", scale: SCALE.quantity } as const
const IN_CURRENCY = { name: "currencyAmount", scale: SCALE.money } as const
const FACTS: Book<FactLine> = { table: "erp_facts", keys: ["legalEntityId", "kind", "date", "itemId", "layerId", "account", "costItemId", "vatRate", "rulesDay", "placeId", "placeAccount", "otherPlaceId", "contractId", "settlementDocumentId", "cashFlowItemId", "otherContractId", "otherDocumentId", "itemGroupId", "madeItemId", "currency"], sums: [AMOUNT, QUANTITY, IN_CURRENCY] }
const SETTLEMENTS: Book<SettlementLine> = { table: "erp_settlements", keys: ["legalEntityId", "side", "counterpartyId", "contractId", "settlementDocumentId", "debtKind", "date", "currency"], sums: [AMOUNT, IN_CURRENCY] }
const VAT: Book<VatLine> = { table: "erp_vat_events", keys: ["legalEntityId", "side", "counterpartyId", "settlementDocumentId", "event", "date"], sums: [AMOUNT, { name: "vat", scale: SCALE.money }] }
const VALUE: Book<ValueLine> = { table: "wh_value_entries", keys: ["legalEntityId", "itemId", "layerId", "date", "direction"], sums: [AMOUNT, QUANTITY] }
const ENTRIES: Book<EntryLine> = {
  table: "acc_entries", keys: ["rowNo", "manual", "legalEntityId", "date", "debit", "credit", "debitAbout", "creditAbout", "content"],
  sums: [AMOUNT, { name: "debitQuantity", scale: SCALE.quantity }, { name: "creditQuantity", scale: SCALE.quantity }],
}
const CASH: Book<CashLine> = { table: "erp_cash_entries", keys: ["legalEntityId", "bankAccountId", "date", "direction", "currency"], sums: [AMOUNT, IN_CURRENCY] }
/** What a column holds when it is not a text, and the accounts, whose empty side is no account at all. */
const HELD: Record<string, "timestamp" | "integer" | "boolean" | "jsonb" | "account"> = { date: "timestamp", rowNo: "integer", manual: "boolean", debitAbout: "jsonb", creditAbout: "jsonb", debit: "account", credit: "account" }
const ROWS_A_STATEMENT = 1000

/** What a line leaves unsaid: a line of manats has no currency and none of it. */
const textOf = <L>(line: L, key: keyof L & string) => String(line[key] ?? "")
const sumIn = <L>(line: L, key: keyof L & string) => String(line[key] ?? "0")
const keyOf = <L>(book: Book<L>, line: L) => book.keys.map((key) => textOf(line, key)).join("|")

/** The lines summed by what names them, in the order of the names; a line of nothing drops out. */
function summed<L>(book: Book<L>, lines: readonly L[]): L[] {
  const sums = new Map<string, { line: L; units: bigint[] }>()
  for (const line of lines) {
    const key = keyOf(book, line)
    const before = sums.get(key)
    sums.set(key, { line, units: book.sums.map((sum, index) => (before?.units[index] ?? 0n) + toUnits(sumIn(line, sum.name), sum.scale)) })
  }
  return [...sums.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .filter(([, { units }]) => units.some((one) => one !== 0n))
    .map(([, { line, units }]) => ({ ...line, ...Object.fromEntries(book.sums.map((sum, index) => [sum.name, fromUnits(units[index], sum.scale)])) }))
}
export const summedMoney = (money: MoneyLines): MoneyLines => ({
  facts: summed(FACTS, money.facts), settlements: summed(SETTLEMENTS, money.settlements), vat: summed(VAT, money.vat), value: summed(VALUE, money.value), entries: summed(ENTRIES, money.entries), cash: summed(CASH, money.cash),
})

const sameBook = <L>(book: Book<L>, a: readonly L[], b: readonly L[]) =>
  a.length === b.length && a.every((line, index) => keyOf(book, line) === keyOf(book, b[index]) && book.sums.every((sum) => line[sum.name] === b[index][sum.name]))
/** Both sides summed. */
export const sameMoney = (a: MoneyLines, b: MoneyLines) => sameBook(FACTS, a.facts, b.facts) && sameBook(SETTLEMENTS, a.settlements, b.settlements) && sameBook(VAT, a.vat, b.vat) && sameBook(VALUE, a.value, b.value) && sameBook(ENTRIES, a.entries, b.entries) && sameBook(CASH, a.cash, b.cash)
export const hasMoney = (money: MoneyLines) => money.facts.length + money.settlements.length + money.vat.length + money.value.length + money.entries.length + money.cash.length > 0

const negated = <L>(book: Book<L>, lines: readonly L[]): L[] => lines.map((line) => ({ ...line, ...Object.fromEntries(book.sums.map((sum) => [sum.name, fromUnits(-toUnits(sumIn(line, sum.name), sum.scale), sum.scale)])) }))
export const negateMoney = (money: MoneyLines): MoneyLines => ({
  facts: negated(FACTS, money.facts), settlements: negated(SETTLEMENTS, money.settlements), vat: negated(VAT, money.vat), value: negated(VALUE, money.value), entries: negated(ENTRIES, money.entries), cash: negated(CASH, money.cash),
})
/**
 * The storno of a document on a day of its own (rule D-4.4): every line it has in force with a minus, the same sides, the
 * same goods, batches, counterparties and invoices; the accounts are the ones of the document's own day.
 */
export const reversedMoney = (money: MoneyLines, date: string): MoneyLines => {
  const on = <L extends { date: string }>(lines: readonly L[]): L[] => lines.map((line) => ({ ...line, date }))
  const { facts, settlements, vat, value, entries, cash } = negateMoney(money)
  return { facts: facts.map((fact) => ({ ...fact, date, rulesDay: fact.rulesDay || fact.date.slice(0, 10) })), settlements: on(settlements), vat: on(vat), value: on(value), entries: on(entries), cash: on(cash) }
}

const column = (name: string) => Prisma.raw(`"${name}"`)

async function readBook<L>(tx: Tx, orgId: string, documentId: string, book: Book<L>): Promise<L[]> {
  const plain = book.keys.filter((key) => key !== "date")
  const names = Prisma.join(plain.map((key) => (HELD[key] === "account" ? Prisma.sql`COALESCE(${column(key)}, '') AS ${column(key)}` : HELD[key] ? Prisma.sql`${column(key)}::text AS ${column(key)}` : column(key))))
  const sums = Prisma.join(book.sums.map((sum) => Prisma.sql`COALESCE(SUM(${column(sum.name)}), 0)::text AS ${column(sum.name)}`))
  const rows = (await tx.$queryRaw`
    SELECT ${names}, to_char("date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date", ${sums}
      FROM ${Prisma.raw(`"${book.table}"`)} WHERE "organizationId" = ${orgId} AND "documentId" = ${documentId}
     GROUP BY ${Prisma.join(plain.map(column))}, "date"`) as L[]
  // The database writes its json with spaces: said again as the code says it, the same line has the same name.
  return summed(book, rows.map((row) => ({ ...row, ...Object.fromEntries(plain.filter((key) => HELD[key] === "jsonb").map((key) => [key, JSON.stringify(JSON.parse(String(row[key])))])) })))
}
/** What a document has in force in the books of money: its lines summed, a corrected one with its storno. */
export async function moneyInForce(tx: Tx, orgId: string, documentId: string): Promise<MoneyLines> {
  return { facts: await readBook(tx, orgId, documentId, FACTS), settlements: await readBook(tx, orgId, documentId, SETTLEMENTS), vat: await readBook(tx, orgId, documentId, VAT), value: await readBook(tx, orgId, documentId, VALUE), entries: await readBook(tx, orgId, documentId, ENTRIES), cash: await readBook(tx, orgId, documentId, CASH) }
}

async function writeBook<L>(tx: Tx, orgId: string, postingId: string, documentId: string, book: Book<L>, lines: readonly L[]) {
  const value = (line: L, key: keyof L & string) => {
    const said = textOf(line, key)
    if (HELD[key] === "account") return Prisma.sql`NULLIF(${said}, '')`
    return HELD[key] ? Prisma.sql`${said}::${Prisma.raw(HELD[key])}` : Prisma.sql`${said}`
  }
  const rows = lines.map((line, index) => Prisma.sql`(${orgId}, ${postingId}, ${index + 1}, ${documentId}, ${Prisma.join(book.keys.map((key) => value(line, key)))}, ${Prisma.join(book.sums.map((sum) => Prisma.sql`${sumIn(line, sum.name)}::numeric`))})`)
  for (let from = 0; from < rows.length; from += ROWS_A_STATEMENT) {
    await tx.$executeRaw`
      INSERT INTO ${Prisma.raw(`"${book.table}"`)} ("organizationId", "postingId", "lineNo", "documentId", ${Prisma.join([...book.keys, ...book.sums.map((sum) => sum.name)].map(column))})
      VALUES ${Prisma.join(rows.slice(from, from + ROWS_A_STATEMENT))}`
  }
}
export async function writeMoney(tx: Tx, orgId: string, postingId: string, documentId: string, money: MoneyLines) {
  await writeBook(tx, orgId, postingId, documentId, FACTS, money.facts)
  await writeBook(tx, orgId, postingId, documentId, SETTLEMENTS, money.settlements)
  await writeBook(tx, orgId, postingId, documentId, VAT, money.vat)
  await writeBook(tx, orgId, postingId, documentId, VALUE, money.value)
  await writeBook(tx, orgId, postingId, documentId, ENTRIES, money.entries)
  await writeBook(tx, orgId, postingId, documentId, CASH, money.cash)
}

/**
 * What stands on the earlier payments of a counterparty at the moment of an invoice (rules R-03a, R-04), the earliest first, without the invoice
 * itself: the advances of its contract, the VAT of each that is in the budget, and the cost and VAT settled ahead. A supplier's claim for the
 * goods we returned is no advance: he gives the money back (rule D-19).
 */
export async function advancesAt(tx: Tx, orgId: string, side: "supplier" | "customer", head: InvoiceHead & { number: string }): Promise<{ advances: StandingAdvance[]; vat: StandingVat[] }> {
  /** The line was written before the invoice: its document is of an earlier moment, or of the same one with a smaller number. */
  const before = Prisma.sql`(l."date" < ${head.date}::timestamp OR l."date" = ${head.date}::timestamp AND w."number" < ${head.number}) AND l."documentId" <> ${head.id}`
  const advances = (await tx.$queryRaw`
    SELECT a."documentId", a."left"::text AS "left", COALESCE(v."vat", 0)::text AS "vat"
      FROM (SELECT l."settlementDocumentId" AS "documentId", SUM(l."amount") AS "left"
              FROM "erp_settlements" l JOIN "erp_documents" w ON w."organizationId" = l."organizationId" AND w."id" = l."documentId"
             WHERE l."organizationId" = ${orgId} AND l."side" = ${side} AND l."debtKind" = 'advance' AND l."legalEntityId" = ${head.legalEntityId} AND l."counterpartyId" = ${head.counterpartyId} AND l."contractId" = ${head.contractId} AND ${before}
             GROUP BY 1 HAVING SUM(l."amount") > 0) a
      JOIN "erp_documents" d ON d."organizationId" = ${orgId} AND d."id" = a."documentId" AND d."kind" <> 'supplier_return'
      LEFT JOIN (SELECT l."settlementDocumentId" AS "documentId", SUM(CASE WHEN l."kind" IN ('vat.due', 'opening.splitVat') THEN l."amount" ELSE -l."amount" END) AS "vat"
                   FROM "erp_facts" l JOIN "erp_documents" w ON w."organizationId" = l."organizationId" AND w."id" = l."documentId"
                  WHERE l."organizationId" = ${orgId} AND l."kind" IN ('vat.due', 'vat.back', 'advance.vat', 'opening.splitVat') AND ${before} GROUP BY 1) v ON v."documentId" = a."documentId"
     ORDER BY d."date", d."number"`) as StandingAdvance[]
  const rates = side === "supplier" ? await bankRatesOf(tx, orgId, advances.map((one) => ({ documentId: one.documentId, contractId: head.contractId }))) : null
  const vat = (await tx.$queryRaw`
    SELECT s."documentId", s."net"::text AS "net", s."vat"::text AS "vat"
      FROM (SELECT l."settlementDocumentId" AS "documentId", SUM(CASE l."event" WHEN 'charged' THEN -l."amount" ELSE l."amount" END) AS "net", SUM(CASE l."event" WHEN 'charged' THEN -l."vat" ELSE l."vat" END) AS "vat"
              FROM "erp_vat_events" l JOIN "erp_documents" w ON w."organizationId" = l."organizationId" AND w."id" = l."documentId"
             WHERE l."organizationId" = ${orgId} AND l."side" = ${side === "customer" ? "sale" : "purchase"} AND l."event" IN ('charged', ${side === "customer" ? "paid" : "settled"}) AND l."legalEntityId" = ${head.legalEntityId} AND l."counterpartyId" = ${head.counterpartyId} AND ${before}
             GROUP BY 1 HAVING SUM(CASE l."event" WHEN 'charged' THEN -l."amount" ELSE l."amount" END) > 0 OR SUM(CASE l."event" WHEN 'charged' THEN -l."vat" ELSE l."vat" END) > 0) s
      JOIN "erp_documents" d ON d."organizationId" = ${orgId} AND d."id" = s."documentId" AND d."kind" IN ('bank_in', 'bank_out', 'cash_in', 'cash_out', 'customer_return', 'receipt_correction', 'settlement')
     ORDER BY d."date", d."number"`) as StandingVat[]
  return { advances: rates ? advances.map((one) => ({ ...one, bankRate: rates.get(one.documentId) ?? null })) : advances, vat }
}

/** «% НДС» of the money these payments sent to a supplier from the bank, by the contract; one of the cash desk is not among them (rule P-06a). */
export async function bankRatesOf(tx: Tx, orgId: string, payments: readonly { documentId: string; contractId: string }[]): Promise<Map<string, VatRate>> {
  if (!payments.length) return new Map()
  const rows = (await tx.$queryRaw`
    SELECT DISTINCT ON (l."documentId", l."contractId") l."documentId", l."contractId", l."vatRate" FROM "erp_payment_lines" l
      JOIN "erp_documents" d ON d."organizationId" = l."organizationId" AND d."id" = l."documentId" AND d."kind" = 'bank_out'
     WHERE l."organizationId" = ${orgId} AND l."documentId" IN (${Prisma.join(payments.map((one) => one.documentId))}) ORDER BY l."documentId", l."contractId", l."lineNo"`) as { documentId: string; contractId: string; vatRate: VatRate }[]
  const found = new Map(rows.filter((row) => payments.some((one) => one.documentId === row.documentId && one.contractId === row.contractId)).map((row) => [row.documentId, row.vatRate]))
  // What a cheaper invoice left as an advance was paid as the invoice was: from the bank, its VAT may be taken again (card 040, rule B-475).
  const over = (await tx.$queryRaw`
    SELECT d."id", MIN(l."vatRate") FILTER (WHERE l."total" <> l."totalBefore") AS "vatRate" FROM "erp_documents" d JOIN "erp_document_lines" l ON l."organizationId" = d."organizationId" AND l."documentId" = d."id"
     WHERE d."organizationId" = ${orgId} AND d."kind" = 'receipt_correction' AND d."id" IN (${Prisma.join(payments.map((one) => one.documentId))})
       AND EXISTS (SELECT 1 FROM "erp_vat_events" v WHERE v."organizationId" = d."organizationId" AND v."settlementDocumentId" = d."basedOnId" AND v."side" = 'purchase' AND v."event" = 'paid' HAVING SUM(v."amount") > 0)
     GROUP BY d."id"`) as { id: string; vatRate: VatRate | null }[]
  for (const row of over) if (row.vatRate) found.set(row.id, row.vatRate)
  // Of an advance that was there before the books began the register keeps what the opening balance says of it: «Вид списания оплаты» (rule A-83).
  const opened = (await tx.$queryRaw`
    SELECT "settlementDocumentId" AS "id", "vatKind" FROM "erp_opening_lines"
     WHERE "organizationId" = ${orgId} AND "debtKind" = 'advance' AND "vatKind" IS NOT NULL AND "settlementDocumentId" IN (${Prisma.join(payments.map((one) => one.documentId))})`) as { id: string; vatKind: VatKind }[]
  for (const row of opened) found.set(row.id, RATE_OF_KIND[row.vatKind])
  return found
}

/** Which of these papers of a supplier have their VAT in the cost: a receipt, a bill of a carrier, and what was returned or corrected of such a receipt (rule A-13). */
export async function withVatInCost(tx: Tx, orgId: string, ids: readonly string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const rows: { id: string }[] = await tx.erpDocument.findMany({ where: { organizationId: orgId, id: { in: [...ids] }, vatInCost: true }, select: { id: true } })
  return new Set(rows.map((row) => row.id))
}
/** What an invoice has still to be paid of its cost and of its VAT, by the settlements with the counterparty (rule D-26v). */
export interface OpenVat { net: string; vat: string; /** Its VAT lies in the cost (rule A-13): a payment of it settles one sum. */ inCost?: boolean }
export async function openVatOf(tx: Tx, orgId: string, documentIds: readonly string[], side: VatLine["side"], without: string): Promise<Map<string, OpenVat>> {
  if (!documentIds.length) return new Map()
  const rows = (await tx.$queryRaw`
    SELECT "settlementDocumentId" AS "id", SUM(CASE "event" WHEN 'charged' THEN "amount" ELSE -"amount" END)::text AS "net", SUM(CASE "event" WHEN 'charged' THEN "vat" ELSE -"vat" END)::text AS "vat"
      FROM "erp_vat_events" WHERE "organizationId" = ${orgId} AND "side" = ${side} AND "event" IN ('charged', ${side === "sale" ? "paid" : "settled"}) AND "settlementDocumentId" IN (${Prisma.join([...documentIds])}) AND "documentId" <> ${without}
     GROUP BY 1`) as ({ id: string } & OpenVat)[]
  const inCost = side === "sale" ? new Set<string>() : await withVatInCost(tx, orgId, documentIds)
  const found = new Map<string, OpenVat>(rows.map(({ id, net, vat }) => [id, { net, vat, ...(inCost.has(id) ? { inCost: true } : {}) }]))
  for (const id of inCost) if (!found.has(id)) found.set(id, { net: "0", vat: "0", inCost: true })
  return found
}

/** The four numbers of an invoice, a supplier's or our own (rules P-02, C-03): «начислено» and «оплачено», each without VAT and its VAT. */
export interface InvoiceVat { charged: string; chargedVat: string; paid: string; paidVat: string }
export async function vatOfInvoices(tx: Tx, orgId: string, documentIds: readonly string[], side: VatLine["side"] = "purchase"): Promise<Map<string, InvoiceVat>> {
  if (!documentIds.length) return new Map()
  const rows = (await tx.$queryRaw`
    SELECT "settlementDocumentId" AS "id",
           COALESCE(SUM("amount") FILTER (WHERE "event" = 'charged'), 0)::text AS "charged", COALESCE(SUM("vat") FILTER (WHERE "event" = 'charged'), 0)::text AS "chargedVat",
           COALESCE(SUM("amount") FILTER (WHERE "event" = 'paid'), 0)::text AS "paid", COALESCE(SUM("vat") FILTER (WHERE "event" = 'paid'), 0)::text AS "paidVat"
      FROM "erp_vat_events" WHERE "organizationId" = ${orgId} AND "side" = ${side} AND "settlementDocumentId" IN (${Prisma.join([...documentIds])})
     GROUP BY 1`) as ({ id: string } & InvoiceVat)[]
  const money = (text: string) => fromUnits(toUnits(text, SCALE.money), SCALE.money)
  return new Map(rows.map(({ id, charged, chargedVat, paid, paidVat }) => [id, { charged: money(charged), chargedVat: money(chargedVat), paid: money(paid), paidVat: money(paidVat) }]))
}
