/**
 * The one door from the CRM's invoices to «Бухгалтерия» (ERP card 036): whether the debt of an invoice lives in the books. Then its money comes by a
 * payment made there, and the CRM neither records it nor changes the state of the invoice by hand (rules CH-04, CH-05).
 */
export { invoiceInBooks, paymentDocument } from "@/lib/erp/crm-invoice-store"
