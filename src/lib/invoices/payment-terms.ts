/**
 * The payment terms of an invoice. «At once» has been stored in two spellings: the new invoice wrote `due_on_receipt`,
 * the correction of one `dueOnReceipt`, and the words were kept only under the second — the customer read the bare code
 * in the invoice (owner's audit of «Финансы», 2026-12-27). One spelling is written now, both are read.
 */
export const PAYMENT_TERMS = ["due_on_receipt", "net15", "net30", "net45", "net60"] as const

export function normalPaymentTerms(terms: string): string {
  return terms === "dueOnReceipt" ? "due_on_receipt" : terms
}

/** The key the words of a term are kept under — `invoices.<key>` of the messages and `paymentTerms` of invoice-html. */
export function paymentTermsKey(terms: string): string {
  return normalPaymentTerms(terms) === "due_on_receipt" ? "dueOnReceipt" : terms
}
