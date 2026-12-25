/**
 * What stands under an account of an entry (ERP cards 026, 028; rules D-2.2, D-7.4, D-7.7): the analytics the card of the
 * account keeps, as far as the document says them. One answer for «ДтКт», the reports of the accountant and the journal.
 * By id: the names are read apart (operation-about-store.ts).
 */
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
  /** The document the debt and the VAT stand on: a storno names the one it takes back. */
  baseId: string
}
/** What brings a batch of its own: the document itself is «партия». */
export const OWN_BATCH: readonly string[] = ["purchase.goods"]

export function analyticsOf(kinds: readonly { kind: string }[], facts: EntryFacts, role: string): AboutValue[] {
  const idOf = (kind: string): string | null => {
    switch (kind) {
      case "items": return facts.itemId
      // A transfer keeps the batch what it was; goods that left with no batch name none.
      case "batches": return facts.batchId
      case "itemGroups": return facts.itemGroupId
      case "vatRates": return role === "income" ? facts.vatRate : null
      case "counterparties": return facts.counterpartyId
      case "contracts": return facts.counterpartyId && facts.contractId
      case "settlementDocuments": case "issuedInvoices": case "receivedInvoices": return facts.counterpartyId && facts.baseId
      // «Статья затрат» or «Прочие доходы и расходы»: the document keeps one of them, its own list knows which.
      case "costItems": case "otherIncomeExpenses": return facts.costItemId
      default: return null
    }
  }
  return kinds.flatMap(({ kind }) => { const id = idOf(kind); return id ? [{ kind, id, text: "" }] : [] })
}
