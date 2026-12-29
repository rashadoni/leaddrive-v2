/**
 * What the page of an invoice shows to whoever holds its link (`/portal/invoice/<viewToken>`): the sheet as the PDF prints
 * it, what is left to pay and how, and what the customer has said there. Nothing of the company's own side is in it — no
 * deal, no author, no reminders. Runs under the invoice's tenant scope.
 */
import type { InvoiceItem } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { organizationToday } from "@/lib/finance/today"
import type { InvoiceAnswer } from "@/lib/invoices/answers"
import { readAnswers } from "@/lib/invoices/answers-store"
import { publicLogoPath } from "@/lib/invoices/logo-link"
import { sellerOf, type InvoiceSeller } from "@/lib/invoices/screen-data"
import { sheetLanguage, type SheetLanguage } from "@/lib/invoices/sheet-words"
import { vatPercent } from "@/lib/invoices/vat-rate"
import { onlinePaymentAvailability } from "@/lib/payments/kapitalbank/invoice-checkout"

/** As the page receives it: a moment is its ISO text. */
export interface PublicInvoice {
  seller: InvoiceSeller
  invoiceNumber: string; title: string | null; status: string
  issueDate: string; dueDate: string | null; paidAt: string | null
  /** The company's own day. */
  today: string
  customer: string | null; customerVoen: string | null
  currency: string; documentLanguage: SheetLanguage
  subtotal: number; discountAmount: number; /** In per cent; null — without VAT. */ vat: number | null; taxAmount: number
  totalAmount: number; paidAmount: number; balanceDue: number
  notes: string | null; terms: string | null; footer: string | null
  items: { name: string; description: string | null; quantity: number; unitPrice: number; discount: number; total: number }[]
  onlinePayment: { available: true; amount: number; currency: string } | { available: false; reason: string }
  /** Their word on the money, while it stands: «we have paid» (and what the company wrote back) or the day they named. */
  word: InvoiceAnswer | null
  /** Their questions with the answers, the newest first. */
  questions: InvoiceAnswer[]
}

export async function publicInvoiceView(orgId: string, invoiceId: string, now = new Date()): Promise<PublicInvoice | null> {
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, organizationId: orgId },
    include: { items: { orderBy: { sortOrder: "asc" } }, company: { select: { name: true } }, contact: { select: { fullName: true } }, payments: { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } } },
  })
  if (!invoice) return null
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })
  const settings = (org?.settings ?? {}) as Record<string, unknown>
  // The page is in the company's look, as the sheet and the letter are; its logo has an address of its own for whoever is not signed in.
  const seller = { ...sellerOf(org?.name, settings, orgId), logo: publicLogoPath(orgId, (settings.invoice ?? {}) as Record<string, unknown>) }
  const today = organizationToday(settings, now).today.toISOString().slice(0, 10)
  const [onlinePayment, answers] = await Promise.all([onlinePaymentAvailability(orgId, invoice), readAnswers(orgId, invoiceId)])
  const paidAt = invoice.payments[0]?.createdAt.toISOString() ?? null
  // Their last word on the money. Taken back, paid since, or a promised day that has passed — and the page asks again.
  const last = answers.find((one) => one.kind !== "question")
  const word = last && (last.state === "open" || last.state === "answered") && !(paidAt && paidAt > last.at) && !(last.kind === "later" && last.day && last.day < today) ? last : null
  return {
    seller,
    invoiceNumber: invoice.invoiceNumber,
    title: invoice.title,
    status: invoice.status,
    issueDate: invoice.issueDate.toISOString(),
    dueDate: invoice.dueDate?.toISOString() ?? null,
    paidAt: invoice.paidAt?.toISOString() ?? null,
    today,
    customer: invoice.company?.name ?? invoice.contact?.fullName ?? invoice.recipientName,
    customerVoen: invoice.voen,
    currency: invoice.currency,
    documentLanguage: sheetLanguage(invoice.documentLanguage),
    subtotal: decimalToNumber(invoice.subtotal),
    discountAmount: decimalToNumber(invoice.discountAmount),
    vat: decimalToNumber(invoice.taxAmount) > 0 ? vatPercent(decimalToNumber(invoice.taxRate)) : null,
    taxAmount: decimalToNumber(invoice.taxAmount),
    totalAmount: decimalToNumber(invoice.totalAmount),
    paidAmount: decimalToNumber(invoice.paidAmount),
    balanceDue: decimalToNumber(invoice.balanceDue),
    notes: invoice.notes, terms: invoice.termsAndConditions, footer: invoice.footerNote,
    items: invoice.items.map((item: InvoiceItem) => ({
      name: item.name,
      description: item.description,
      quantity: item.quantity,
      unitPrice: decimalToNumber(item.unitPrice),
      discount: item.discount,
      total: decimalToNumber(item.total),
    })),
    onlinePayment: onlinePayment.available
      ? { available: true, amount: onlinePayment.amount, currency: onlinePayment.currency }
      : { available: false, reason: onlinePayment.reason },
    word,
    questions: answers.filter((one) => one.kind === "question").slice(0, 10),
  }
}

