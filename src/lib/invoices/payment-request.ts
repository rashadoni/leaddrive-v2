/**
 * What «Record payment» on an invoice's page sends. The route reads its body strictly and names the way of paying
 * `paymentMethod`; the page sent `method`, so every payment recorded there was refused («Unrecognized key») — since
 * at least 2026-09-09 — and its list read `method` too, showing «paymentMethod_undefined». The Postgres test posts
 * exactly this to the real route.
 */
export interface InvoicePaymentForm {
  amount: string | number
  method: string
  paymentDate: string
  reference: string
  notes: string
}

export function invoicePaymentBody(form: InvoicePaymentForm) {
  return {
    amount: Number(form.amount),
    paymentMethod: form.method,
    paymentDate: form.paymentDate,
    reference: form.reference || null,
    notes: form.notes || null,
  }
}
