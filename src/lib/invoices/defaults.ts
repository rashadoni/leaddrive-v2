/**
 * What «Настройки → Счета» says a new invoice starts with: the prefix of its number, its terms and its VAT rate. The page
 * kept all three from the first day and nothing read them (audit of «Финансы», 2026-12-27).
 */
import { offeredVatRate } from "@/lib/country/profile"
import { normalPaymentTerms, PAYMENT_TERMS } from "@/lib/invoices/payment-terms"
import { normalizeTaxRate } from "@/lib/validation/numeric"

const PREFIX = "INV-"

export interface InvoiceDefaults {
  numberPrefix: string; paymentTerms: string
  /** Of an invoice with VAT; nobody wrote one — the standard rate of the company's country, 0 where there is none to offer. */
  taxRate: number
  /** Whether a new invoice starts with VAT: only for a company that said itself that it pays it («ƏDV ödəyicisisiniz?»). */
  includeVat: boolean
}

/** What a number starts with: letters, digits and the signs a number is written with — anything else would break a file name or a search. */
export function numberPrefixOf(typed: unknown): string {
  const prefix = typeof typed === "string" ? typed.trim().replace(/[^\p{L}\d._/-]/gu, "").slice(0, 12) : ""
  // «INV» and «INV-» are one prefix: the year does not run into the letters.
  return !prefix ? PREFIX : /[\p{L}\d]$/u.test(prefix) ? `${prefix}-` : prefix
}

/** `settings` — `Organization.settings` as stored. */
export function invoiceDefaults(settings: unknown): InvoiceDefaults {
  const invoice = ((settings ?? {}) as { invoice?: Record<string, unknown> }).invoice ?? {}
  const terms = normalPaymentTerms(String(invoice.defaultPaymentTerms ?? ""))
  return {
    numberPrefix: numberPrefixOf(invoice.numberPrefix),
    paymentTerms: (PAYMENT_TERMS as readonly string[]).includes(terms) ? terms : "net30",
    taxRate: normalizeTaxRate(Number(invoice.defaultTaxRate) || 0) || offeredVatRate(settings),
    includeVat: invoice.taxRegime === "vat",
  }
}
