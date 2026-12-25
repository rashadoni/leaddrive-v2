import { logAudit, prisma } from "@/lib/prisma"
import { NO_TERMS, type PaymentTerms } from "@/lib/erp/payment-terms"

/** Reads and writes of «Сроки оплаты» (ERP card 031): one for the whole tenant, as «Параметры учёта» are. */
export async function readPaymentTerms(orgId: string): Promise<PaymentTerms> {
  const row: PaymentTerms | null = await prisma.erpAccountingParameters.findFirst({ where: { organizationId: orgId }, select: { customerDays: true, supplierDays: true, invoiceDays: true } })
  return row ?? NO_TERMS
}

/** A written document keeps the day it has; a new one, and one whose date is changed, takes these days. */
export async function writePaymentTerms(orgId: string, userId: string, terms: PaymentTerms): Promise<PaymentTerms> {
  const before = await readPaymentTerms(orgId)
  await prisma.erpAccountingParameters.upsert({
    where: { organizationId: orgId }, create: { organizationId: orgId, ...terms, updatedById: userId }, update: { ...terms, updatedById: userId },
  })
  if ((Object.keys(terms) as (keyof PaymentTerms)[]).some((key) => before[key] !== terms[key])) {
    await logAudit(orgId, "update", "erp_accounting_parameters", orgId, "paymentTerms", { oldValue: before, newValue: terms, userId })
  }
  return terms
}
