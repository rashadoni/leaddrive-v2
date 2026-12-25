/**
 * What a document says to someone whose profile does not show sums (ERP card 023, u1-A-87): the goods and the
 * quantities stand, every price and total is gone from the answer — not hidden by the screen. `sums: false` tells the
 * screen to ask for none. What the person writes keeps the sums that are there (documents-store, `keepSums`).
 */
import { documentTotals } from "@/lib/erp/document-math"
import type { DocumentCard, DocumentHead, DocumentLine } from "@/lib/erp/documents-store"

const NOTHING = documentTotals([])
type Figures = Pick<DocumentLine, "price" | "amount" | "vat" | "total">

export const lineWithoutSums = <T extends Partial<Figures>>(line: T): T => ({
  ...line, ...("price" in line ? { price: "0" } : {}), ...("amount" in line ? { amount: "0.00" } : {}), ...("vat" in line ? { vat: "0.00" } : {}), ...("total" in line ? { total: "0.00" } : {}),
})
export const headWithoutSums = <T extends Pick<DocumentHead, "totals">>(head: T): T => ({ ...head, totals: NOTHING })
export const cardWithoutSums = <T extends DocumentCard>(card: T): T & { sums: false } => ({
  ...headWithoutSums(card), lines: card.lines.map(lineWithoutSums), invoice: null, sums: false, cost: null, advances: [],
  // What did not come is said by its quantity; what is not goods — by its name.
  eqaime: card.eqaime ? { ...card.eqaime, total: "0.00", difference: "0.00", outside: card.eqaime.outside.filter((one) => one.kind === "line").map((one) => ({ ...one, total: "0.00" })) } : null,
})
/** The accounts of a document are for whoever reads «Бухгалтерия» (rule A-46); the lines of a count stay apart by theirs. */
export const accountsSeenBy = <T extends DocumentCard>(open: boolean, card: T): T & { accountsOpen: boolean } => (open ? { ...card, accountsOpen: true } : {
  ...card, accountsOpen: false, costAccount: "", costItemId: "", costItemName: "",
  lines: card.lines.map((line) => ({ ...line, costAccount: "", costItemId: "", costItemName: "" })),
})
