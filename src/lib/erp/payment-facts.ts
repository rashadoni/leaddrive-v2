/**
 * What a posted payment says to the books (ERP card 033; rules D-13–D-18, D-16a, S-01b, D-20–D-25a): its facts, with an account only where
 * the payment itself names one. Pure; apart from `payments.ts`, which the screens read too, because the books know the database.
 */
import { CASH_DESK } from "@/lib/erp/account-rules"
import { SCALE, fromUnits, toUnits, type VatRate } from "@/lib/erp/document-math"
import { BUDGET_VAT, factOf, type FactLine, type OpenVat, type VatLine } from "@/lib/erp/money-books"
import type { MoneyKind, MoneyOperation } from "@/lib/erp/money-documents"
import { CLAIM_ACCOUNT } from "@/lib/erp/returns"
import { ACCOUNTABLE_ACCOUNT, DEPOSIT_VAT_ACCOUNT, depositShare, OPERATION_FORMS, settlementSide, throughDeposit, vatDueOfParts, vatInside, vatOfParts, type RepaidByLine } from "@/lib/erp/payments"

const toMoney = (text: string) => toUnits(text, SCALE.money)
const positive = (text: string) => text.replace("-", "")

export interface PaymentFactsAsked {
  kind: MoneyKind; operation: MoneyOperation; id: string; legalEntityId: string; date: string; amount: string
  bankAccountId: string | null; otherBankAccountId: string | null; moneyAccount: string | null; costAccount: string | null; costItemId: string | null; cashFlowItemId: string | null; vatDue: boolean
  /** The employee it is given to or comes back from (card 047i). */
  personId?: string | null
  /** «Списать НДС с депозитного счета», or its coming there from a buyer; «Это оплата НДС» (rules D-31, D-31a). */
  vatFromDeposit?: boolean; vatPayment?: boolean
  lines: readonly { contractId: string | null; amount: string; vatRate: VatRate; vatAmount: string; debtAccount: string | null; advanceAccount: string | null; cashFlowItemId: string | null; settlementDocumentId?: string | null }[]
}
/** «Выделение НДС из дохода» of the policy of the payment's month. */
export interface PaymentVatMode { split: boolean }

/** The VAT the money of a buyer makes due the same day, by what it paid: at the bank by the tick, at the cash desk always, and only where it is split off. */
function dueToBudget(asked: PaymentFactsAsked, repaid: readonly RepaidByLine[], mode: PaymentVatMode): { documentId: string; contractId: string; rate: VatRate; /** The part of the payment, with VAT. */ sum: string; vat: string }[] {
  if (asked.operation !== "customer_payment" || !mode.split || asked.kind !== "cash_in" && !asked.vatDue) return []
  return asked.lines.flatMap((line, index) => {
    const parts = repaid.filter((one) => one.line === index)
    const sums = parts.map((one) => positive(one.amount))
    return vatDueOfParts(line.vatAmount, line.vatRate, sums).flatMap((vat, at) => (toMoney(vat) === 0n ? [] : [{ documentId: parts[at].documentId ?? asked.id, contractId: parts[at].contractId, rate: line.vatRate, sum: sums[at], vat }]))
  })
}

/**
 * Money given back to a buyer takes the VAT of it out of the budget the same day (rules D-19, C-06a): by each advance it took from, by the
 * sum given back alone — even of an advance whose VAT never went there, and whatever the tick says.
 */
function backFromBudget(asked: PaymentFactsAsked, repaid: readonly RepaidByLine[], mode: PaymentVatMode): { documentId: string; contractId: string; rate: VatRate; sum: string; vat: string }[] {
  if (asked.operation !== "customer_refund" || !mode.split) return []
  return asked.lines.flatMap((line, index) => {
    const parts = repaid.filter((one) => one.line === index)
    const sums = parts.map((one) => positive(one.amount))
    return vatOfParts(line.vatAmount, line.vatRate, sums).flatMap((vat, at) => (toMoney(vat) === 0n ? [] : [{ documentId: parts[at].documentId ?? asked.id, contractId: parts[at].contractId, rate: line.vatRate, sum: sums[at], vat }]))
  })
}

/**
 * The facts of a posted payment: one for each invoice and each advance (rules D-13–D-17), one for money with a counter account
 * (D-20, D-24, D-25a), one between our own places (D-21–D-23) and none for the twin that moves nothing (D-23a). Money from a buyer
 * makes its VAT due the same day: at the bank by the tick, at the cash desk always (D-16a, D-18, C-05). With no VAT split off
 * the tick gives no entry, and the money stands on the buyer's account without a document of settlement (S-01b).
 */
export function paymentFacts(asked: PaymentFactsAsked, repaid: readonly RepaidByLine[], mode: PaymentVatMode, /** The returns to a supplier among what it pays (card 040). */ claims: ReadonlySet<string> = new Set()): FactLine[] {
  const { kind, operation, legalEntityId, date } = asked
  const form = OPERATION_FORMS[operation]
  const into = kind.endsWith("_in")
  const place = asked.bankAccountId ?? CASH_DESK
  if (!form.moves || toMoney(asked.amount) <= 0n) return []
  const of = { legalEntityId, date, itemId: "" }
  if (form.other) {
    const other = asked.otherBankAccountId ?? CASH_DESK
    // «Счёт учёта» is of the document's own place; «Счёт дебета» of a transfer — of the place the money came to.
    return [factOf({ ...of, kind: "transfer.money", amount: asked.amount, cashFlowItemId: asked.cashFlowItemId ?? "", ...(into ? { placeId: other, otherPlaceId: place, account: asked.moneyAccount ?? "" } : { placeId: place, placeAccount: asked.moneyAccount ?? "", otherPlaceId: other, account: asked.costAccount ?? "" }) })]
  }
  const at = { placeId: place, placeAccount: asked.moneyAccount ?? "" }
  if (form.person) return [factOf({ ...of, ...at, kind: into ? "receipt.accountable" : "payment.accountable", amount: asked.amount, account: asked.costAccount || ACCOUNTABLE_ACCOUNT, cashFlowItemId: asked.cashFlowItemId ?? "", otherDocumentId: asked.personId ?? "" })]
  if (form.counter) return [factOf({ ...of, ...at, kind: into ? "receipt.income" : "payment.expense", amount: asked.amount, account: asked.costAccount ?? "", costItemId: asked.costItemId ?? "", cashFlowItemId: asked.cashFlowItemId ?? "" })]
  const side = settlementSide(form.settles!)
  const plain = operation === "customer_payment" && asked.vatDue && !mode.split
  // The VAT of what each invoice takes goes through the deposit account, the rest through the payment's own: one payment, two entries (rules D-31, D-31a, D-31b).
  const shares = new Map<RepaidByLine, string>()
  if (throughDeposit(asked)) for (const [index, line] of asked.lines.entries()) {
    const parts = repaid.filter((one) => one.line === index)
    vatOfParts(depositShare(operation, [line]), into ? line.vatRate : "18", parts.map((one) => positive(one.amount))).forEach((share, nth) => shares.set(parts[nth], share))
  }
  const facts = repaid.flatMap((one) => {
    const line = asked.lines[one.line]
    const advance = one.debtKind === "advance" && !plain
    const whole = factOf({
      ...of, ...at, kind: `${into ? "receipt" : "payment"}.${side}${advance ? "Advance" : ""}`, amount: positive(one.amount), account: (advance ? line.advanceAccount ?? (claims.has(one.documentId ?? "") ? CLAIM_ACCOUNT : null) : line.debtAccount) ?? "",
      contractId: one.contractId, vatRate: line.vatRate, settlementDocumentId: plain ? "" : one.documentId ?? asked.id, cashFlowItemId: line.cashFlowItemId ?? asked.cashFlowItemId ?? "",
    })
    const share = shares.get(one)
    if (!share || toMoney(share) === 0n) return [whole]
    return [{ ...whole, amount: fromUnits(toMoney(whole.amount) - toMoney(share), SCALE.money) }, { ...whole, amount: share, placeId: asked.otherBankAccountId ?? "", placeAccount: DEPOSIT_VAT_ACCOUNT }]
  }).filter((fact) => toMoney(fact.amount) !== 0n)
  const budget = (kindOf: "vat.due" | "vat.back", rows: ReturnType<typeof dueToBudget>) => rows.map((one) => factOf({ ...of, kind: kindOf, amount: one.vat, account: BUDGET_VAT, vatRate: one.rate, contractId: one.contractId, settlementDocumentId: one.documentId }))
  return [...facts, ...budget("vat.due", dueToBudget(asked, repaid, mode)), ...budget("vat.back", backFromBudget(asked, repaid, mode))]
}

const least = (a: bigint, b: bigint) => (a < b ? a : b)
const above = (units: bigint) => (units > 0n ? units : 0n)

/**
 * What a payment does to the VAT of the invoices it paid (rules D-26–D-26v, D-28a, D-29, K-02, P-02, P-06a) — three numbers of one payment,
 * which the program keeps apart. With the counterparty: «Сумма НДС» of the payment and the rest of it as cost, each onto what the
 * invoice still has of its own kind; what finds nothing there stands on the payment itself, as an advance does. For the
 * offset of a purchase: by the sum of the payment and its rate alone, only from the bank. In the budget: the same as the entries say.
 * `open` — what stood on the invoices before this payment.
 */
export function paymentVat(asked: PaymentFactsAsked & { counterpartyId: string }, repaid: readonly RepaidByLine[], mode: PaymentVatMode, open: ReadonlyMap<string, OpenVat>, claims: readonly string[] = []): VatLine[] {
  const { kind, operation, legalEntityId, date, counterpartyId } = asked
  const back = OPERATION_FORMS[operation].back === true
  if (operation !== "customer_payment" && operation !== "supplier_payment" && !back) return []
  const side = operation === "customer_payment" || operation === "customer_refund" ? "sale" : "purchase"
  const made: VatLine[] = []
  const say = (event: VatLine["event"], documentId: string, amount: bigint, vat: bigint) => {
    if (amount !== 0n || vat !== 0n) made.push({ legalEntityId, side, counterpartyId, settlementDocumentId: documentId, event, date, amount: fromUnits(amount, SCALE.money), vat: fromUnits(vat, SCALE.money) })
  }
  const left = new Map([...open].map(([id, one]) => [id, { net: above(toMoney(one.net)), vat: above(toMoney(one.vat)) }]))
  /** Of an invoice whose VAT lies in the cost the money is one sum: nothing of it waits for the offset (rule A-13). */
  const whole = (id: string | null | undefined) => side === "purchase" && Boolean(id && open.get(id)?.inCost)
  for (const [index, line] of asked.lines.entries()) {
    const parts = repaid.filter((one) => one.line === index)
    // «Это оплата НДС»: with the supplier the whole payment is VAT; the register of the offsets does not hear of it (rules D-31, D-26v).
    const shares = operation === "supplier_payment" && asked.vatPayment ? parts.map((one) => positive(one.amount)) : vatOfParts(line.vatAmount, line.vatRate, parts.map((one) => positive(one.amount)))
    if (back) {
      // What was settled is open again, on the document it was settled by.
      parts.forEach((part, at) => { const vat = whole(part.documentId) ? 0n : toMoney(shares[at]); say(side === "sale" ? "paid" : "settled", part.documentId ?? asked.id, vat - toMoney(positive(part.amount)), -vat) })
      // In the register of the offsets the money of a return stands with a minus on the return, whether the supplier owed it or not (rule D-19a).
      const claim = line.settlementDocumentId ?? parts.find((part) => claims.includes(part.documentId ?? ""))?.documentId ?? ""
      if (kind === "bank_in" && claims.includes(claim)) { const taken = whole(claim) ? 0n : toMoney(vatInside(line.amount, line.vatRate)); say("paid", claim, taken - toMoney(line.amount), -taken) }
      continue
    }
    parts.forEach((part, at) => {
      const sum = toMoney(positive(part.amount)), vat = whole(part.documentId) ? 0n : toMoney(shares[at]), net = sum - vat
      const invoice = part.debtKind === "debt" && part.documentId ? left.get(part.documentId) : undefined
      const onVat = invoice ? least(vat, invoice.vat) : 0n, onNet = invoice ? least(net, invoice.net) : 0n
      const settled = side === "sale" ? "paid" : "settled"
      if (invoice) {
        invoice.vat -= onVat
        invoice.net -= onNet
        say(settled, part.documentId!, onNet, onVat)
      }
      say(settled, asked.id, net - onNet, vat - onVat)
      if (side === "purchase" && kind === "bank_out" && part.debtKind === "debt" && part.documentId) {
        const taken = whole(part.documentId) ? 0n : toMoney(vatInside(positive(part.amount), line.vatRate))
        say("paid", part.documentId, sum - taken, taken)
      }
    })
  }
  for (const { documentId, rate, sum, vat } of dueToBudget(asked, repaid, mode)) say("recognized", documentId, rate === "none" ? toMoney(sum) : toMoney(sum) - toMoney(vat), toMoney(vat))
  for (const { documentId, sum, vat } of backFromBudget(asked, repaid, mode)) say("recognized", documentId, toMoney(vat) - toMoney(sum), -toMoney(vat))
  return made
}
