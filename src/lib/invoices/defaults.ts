/**
 * What «Настройки → Счета» says a new invoice starts with: the prefix of its number, its terms and its VAT rate. The page
 * kept all three from the first day and nothing read them (audit of «Финансы», 2026-12-27).
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { readReminderPlan } from "@/lib/invoices/reminder-plan"
import { normalPaymentTerms, PAYMENT_TERMS } from "@/lib/invoices/payment-terms"
import { normalizeTaxRate } from "@/lib/validation/numeric"

const PREFIX = "INV-"
const VAT = 0.18

export interface InvoiceDefaults { numberPrefix: string; paymentTerms: string; /** Of an invoice with VAT: whether it has VAT the person says. */ taxRate: number }

/** `settings` — `Organization.settings` as stored. */
export function invoiceDefaults(settings: unknown): InvoiceDefaults {
  const invoice = ((settings ?? {}) as { invoice?: Record<string, unknown> }).invoice ?? {}
  // Letters, digits and the signs a number is written with; anything else would break a file name or a search.
  const prefix = typeof invoice.numberPrefix === "string" ? invoice.numberPrefix.trim().replace(/[^\p{L}\d._/-]/gu, "").slice(0, 12) : ""
  const terms = normalPaymentTerms(String(invoice.defaultPaymentTerms ?? ""))
  return {
    // «INV» and «INV-» are one prefix: the year does not run into the letters.
    numberPrefix: !prefix ? PREFIX : /[\p{L}\d]$/u.test(prefix) ? `${prefix}-` : prefix,
    paymentTerms: (PAYMENT_TERMS as readonly string[]).includes(terms) ? terms : "net30",
    taxRate: normalizeTaxRate(Number(invoice.defaultTaxRate) || 0) || VAT,
  }
}

/** What «Belə olsun: bütün yeni hesablar üçün» left for a new invoice (…/invoices/[id]/reminder-plan); nothing — nobody is reminded by itself. */
export async function planForNewInvoice(orgId: string): Promise<Prisma.InputJsonValue | undefined> {
  const org: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const plan = readReminderPlan(((org?.settings ?? {}) as { invoice?: { reminderPlan?: unknown } }).invoice?.reminderPlan)
  return plan.on ? (plan as unknown as Prisma.InputJsonValue) : undefined
}
