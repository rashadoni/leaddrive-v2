/**
 * What a posted payment says to the books (ERP card 033; rules D-13–D-18, D-16a, S-01b, D-20–D-25a): its facts, with an account only where
 * the payment itself names one. Pure; apart from `payments.ts`, which the screens read too, because the books know the database.
 */
import { CASH_DESK } from "@/lib/erp/account-rules"
import { SCALE, toUnits, type VatRate } from "@/lib/erp/document-math"
import { BUDGET_VAT, factOf, type FactLine } from "@/lib/erp/money-books"
import type { MoneyKind, MoneyOperation } from "@/lib/erp/money-documents"
import { OPERATION_FORMS, settlementSide, vatOfParts, type RepaidByLine } from "@/lib/erp/payments"

const toMoney = (text: string) => toUnits(text, SCALE.money)

export interface PaymentFactsAsked {
  kind: MoneyKind; operation: MoneyOperation; id: string; legalEntityId: string; date: string; amount: string
  bankAccountId: string | null; otherBankAccountId: string | null; moneyAccount: string | null; costAccount: string | null; costItemId: string | null; cashFlowItemId: string | null; vatDue: boolean
  lines: readonly { contractId: string | null; amount: string; vatRate: VatRate; vatAmount: string; debtAccount: string | null; advanceAccount: string | null; cashFlowItemId: string | null }[]
}
/** «Выделение НДС из дохода» of the policy of the payment's month. */
export interface PaymentVatMode { split: boolean }

/**
 * The facts of a posted payment: one for each invoice and each advance (rules D-13–D-17), one for money with a counter account
 * (D-20, D-24, D-25a), one between our own places (D-21–D-23) and none for the twin that moves nothing (D-23a). Money from a buyer
 * makes its VAT due the same day: at the bank by the tick, at the cash desk always (D-16a, D-18, C-05). With no VAT split off
 * the tick gives no entry, and the money stands on the buyer's account without a document of settlement (S-01b).
 */
export function paymentFacts(asked: PaymentFactsAsked, repaid: readonly RepaidByLine[], mode: PaymentVatMode): FactLine[] {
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
  if (form.counter) return [factOf({ ...of, ...at, kind: into ? "receipt.income" : "payment.expense", amount: asked.amount, account: asked.costAccount ?? "", costItemId: asked.costItemId ?? "", cashFlowItemId: asked.cashFlowItemId ?? "" })]
  const side = settlementSide(form.settles!)
  const due = operation === "customer_payment" && (kind === "cash_in" || asked.vatDue)
  const plain = operation === "customer_payment" && asked.vatDue && !mode.split
  const facts = repaid.map((one) => {
    const line = asked.lines[one.line]
    const advance = one.debtKind === "advance" && !plain
    return factOf({
      ...of, ...at, kind: `${into ? "receipt" : "payment"}.${side}${advance ? "Advance" : ""}`, amount: one.amount.replace("-", ""), account: (advance ? line.advanceAccount : line.debtAccount) ?? "",
      contractId: one.contractId, settlementDocumentId: plain ? "" : one.documentId ?? asked.id, cashFlowItemId: line.cashFlowItemId ?? asked.cashFlowItemId ?? "",
    })
  })
  if (!due || !mode.split) return facts
  return [...facts, ...asked.lines.flatMap((line, index) => {
    const parts = repaid.filter((one) => one.line === index)
    return vatOfParts(line.vatAmount, line.vatRate, parts.map((one) => one.amount.replace("-", ""))).flatMap((amount, at) => (toMoney(amount) === 0n ? [] : [
      factOf({ ...of, kind: "vat.due", amount, account: BUDGET_VAT, vatRate: line.vatRate, contractId: parts[at].contractId, settlementDocumentId: parts[at].documentId ?? asked.id }),
    ]))
  })]
}
