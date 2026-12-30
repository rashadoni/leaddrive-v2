/**
 * What stands under an account of an entry (ERP cards 026, 028; rules D-2.2, D-7.4, D-7.7): the analytics the card of the
 * account keeps, as far as the document says them. One answer for «ДтКт», the reports of the accountant and the journal.
 * By id: the names are read apart (operation-about-store.ts).
 */
import { CASH_DESK } from "@/lib/erp/account-rules"
import type { AboutValue } from "@/lib/erp/operations"

/** What a document and its fact know of an entry. */
export interface EntryFacts {
  kind: string
  itemId: string | null
  itemGroupId: string | null
  /** The batch the goods are of: the document that brought them. */
  batchId: string
  costItemId: string
  vatRate: string
  counterpartyId: string | null
  contractId: string | null
  /** The document the debt and the VAT stand on: a storno names the one it takes back, a payment — what it pays; "" — none. */
  baseId: string
  /** Of an advance an invoice takes: the invoice itself, whose debt falls (card 035). */
  ownId?: string
  /** Of money (card 033): our place it left or came to, the other place of a transfer, the article. */
  placeId?: string
  otherPlaceId?: string
  cashFlowItemId?: string
  /** Of a correction of debts (card 036): the contract and the document of its second side. */
  otherContractId?: string
  otherDocumentId?: string
}
/**
 * Which side of a correction is the second one: the debt an advance closes, the buyer's debt that meets ours. Of a return (card 040): the VAT, which
 * stands on the return itself when the invoice was paid (rule V-01b), and the invoice whose paid part it takes over.
 */
const SECOND: Readonly<Record<string, string>> = { "adjust.advance": "customer", "adjust.advanceOut": "supplier", "adjust.debts": "customer", "return.vat": "returnVat", "return.owed": "customer", "return.advance": "supplier" }
/** What brings a batch of its own: the document itself is «партия». */
export const OWN_BATCH: readonly string[] = ["purchase.goods", "customs.cost", "vat.cost"]

/** `debit` — which side of the entry it is: the two sides of a transfer are two places of ours. */
export function analyticsOf(kinds: readonly { kind: string }[], facts: EntryFacts, role: string, debit = false): AboutValue[] {
  const place = facts.kind === "transfer.money" && debit ? facts.otherPlaceId : facts.placeId
  const second = SECOND[facts.kind] === role
  const idOf = (kind: string): string | null => {
    switch (kind) {
      case "items": return facts.itemId
      // A transfer keeps the batch what it was; goods that left with no batch name none.
      case "batches": return facts.batchId
      case "itemGroups": return facts.itemGroupId
      case "vatRates": return role === "income" ? facts.vatRate : null
      case "counterparties": return facts.counterpartyId
      case "contracts": return facts.counterpartyId && (second ? facts.otherContractId ?? null : facts.contractId)
      case "settlementDocuments": case "issuedInvoices": case "receivedInvoices": if (second) return facts.counterpartyId && (facts.otherDocumentId ?? null)
        return facts.counterpartyId && (facts.kind.startsWith("advance.") && (role === "customer" || role === "supplier") ? facts.ownId ?? null : facts.baseId)
      // «Статья затрат» or «Прочие доходы и расходы»: the document keeps one of them, its own list knows which.
      case "costItems": case "otherIncomeExpenses": return facts.costItemId
      case "bankAccounts": return role === "money" && place && place !== CASH_DESK ? place : null
      // «Вид платежа в бюджет» of an opening balance (rule A-81): the document keeps it where an article stands.
      case "budgetPaymentKinds": return facts.kind.startsWith("opening.budget") ? facts.costItemId : null
      // «Əsas vəsaitlər»: the thing itself (card 047h).
      case "fixedAssets": return facts.kind.startsWith("asset.") ? facts.otherDocumentId ?? null : null
      // «Təhtəlhesab şəxs» (card 047i).
      case "employees": return facts.kind.includes("accountable") ? facts.otherDocumentId ?? null : null
      case "cashFlowItems": return role === "money" ? facts.cashFlowItemId ?? null : null
      default: return null
    }
  }
  return kinds.flatMap(({ kind }) => { const id = idOf(kind); return id ? [{ kind, id, text: "" }] : [] })
}

/**
 * «Содержание» as the program words it, by the kind of the entry — and by the document where two of them say it differently: the
 * cash desk «Зачет НДС», the bank «Начисление НДС при поступлении денег» (rule C-04); money taken from the bank and brought to it; the closing of a month (B-517).
 */
export function contentWord(kind: string, document: string): string {
  const cash = document === "cash_in" || document === "cash_out"
  if (cash && (kind === "vat.due" || kind === "transfer.money")) return `${kind.replace(".", "_")}_${document}`
  if (kind.startsWith("result.")) return kind.replace(".", "_")
  if (document === "month_operation" && !kind.startsWith("rate.")) return kind === "asset.wear" ? "asset_wear" : kind === "production.output" ? "output_adjust" : "cost_adjust"
  if (document === "customer_return" && (kind === "sale.cost" || kind === "sale.revenue")) return "return_goods"
  return kind.replace(".", "_")
}
