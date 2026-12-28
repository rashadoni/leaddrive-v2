/**
 * What the card of an invoice and its form are drawn with beside the invoice itself: the company's requisites as the
 * document prints them, what was sent to the customer, and what a form offers to press — the last customers and the
 * products most often invoiced. Runs inside the tenant scope of the route.
 */
import type { Prisma } from "@prisma/client"
import { loadAdvance } from "@/lib/finance/bank-statement/split-store"
import { OPEN_INVOICE_STATUSES } from "@/lib/finance/open-items"
import { prisma } from "@/lib/prisma"
import { markUrlForPage } from "@/lib/company-marks"
import { companySigner } from "@/lib/company-signer"
import { sheetHex } from "@/lib/invoices/look"
import { readAnswers } from "@/lib/invoices/answers-store"
import { REMINDER_WENT } from "@/lib/invoices/board-store"
import { readReminderPlan } from "@/lib/invoices/reminder-plan"
import { letterReason, readWhatsappSetting, type LetterReason } from "@/lib/invoices/whatsapp/sender"
import { organizationToday } from "@/lib/finance/today"

/** Who the document is from (`settings.invoice`): what stands on the sheet, never the stamp or the file names. */
export interface InvoiceSeller {
  name: string; voen: string; address: string; phone: string; email: string
  bank: string; account: string; bankCode: string; bankSwift: string; bankVoen: string; bankCorr: string
  signer: string; signerTitle: string
  /** An address the browser may open; the colour of the sheet, as a hex. */
  logo: string; color: string
  terms: string; footer: string
}

export interface SentReminder {
  id: string; at: string; channel: string; status: string; byItself: boolean; recipient: string | null; planDay: number | null; dueOn: string | null
  readAt: string | null; repliedAt: string | null
  /** The company writes in WhatsApp and this one went by letter: why. */
  why: LetterReason | "refused" | null
}


const word = (value: unknown) => (typeof value === "string" ? value.trim() : "")

export function sellerOf(organizationName: string | null | undefined, settings: unknown, orgId: string): InvoiceSeller {
  const invoice = ((settings ?? {}) as { invoice?: Record<string, unknown> }).invoice ?? {}
  const signer = companySigner(invoice)
  return {
    name: word(invoice.companyName) || word(organizationName), voen: word(invoice.companyVoen), address: word(invoice.companyAddress), phone: word(invoice.companyPhone), email: word(invoice.companyEmail),
    bank: word(invoice.bankName), account: word(invoice.bankAccount), bankCode: word(invoice.bankCode), bankSwift: word(invoice.bankSwift), bankVoen: word(invoice.bankVoen), bankCorr: word(invoice.bankCorrAccount),
    signer: signer.name ?? "", signerTitle: signer.title ?? "",
    logo: markUrlForPage(orgId, invoice, "logo"), color: sheetHex(invoice.accentColor),
    terms: word(invoice.termsAndConditions), footer: word(invoice.footerNote),
  }
}

export async function loadCardExtras(orgId: string, invoice: { id: string; chainJourneyId: string | null; status: string; currency: string; companyId: string | null; recipientName: string | null; company: { name: string } | null; balanceDue: unknown }) {
  // A draft only says that the advance is there; what is paid or cancelled needs none.
  const owes = (invoice.status === "draft" || OPEN_INVOICE_STATUSES.includes(invoice.status)) && Number(invoice.balanceDue) > 0
  const [org, reminders, chain, advance, answers] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }) as Promise<{ name: string; settings: unknown } | null>,
    prisma.invoiceReminder.findMany({ where: { organizationId: orgId, invoiceId: invoice.id, status: { in: [...REMINDER_WENT, "failed"] } }, orderBy: { createdAt: "desc" }, take: 50 }) as Promise<{ id: string; createdAt: Date; channel: string; status: string; planDay: number | null; dueOn: Date | null; recipient: string | null; readAt: Date | null; repliedAt: Date | null; waProblem: string | null }[]>,
    invoice.chainJourneyId ? prisma.journeyEnrollment.count({ where: { organizationId: orgId, journeyId: invoice.chainJourneyId, status: "active" } }) as Promise<number> : null,
    owes ? loadAdvance(orgId, { side: "in", companyId: invoice.companyId, name: invoice.company?.name ?? invoice.recipientName, currency: invoice.currency }) : null,
    readAnswers(orgId, invoice.id),
  ])
  return {
    seller: sellerOf(org?.name, org?.settings, orgId),
    /** Whether every new invoice starts with «CRM özü xatırladır» on. */
    planForNew: readReminderPlan(((org?.settings ?? {}) as { invoice?: { reminderPlan?: unknown } }).invoice?.reminderPlan).on,
    today: organizationToday(org?.settings, new Date()).today.toISOString().slice(0, 10),
    reminders: reminders.map((row): SentReminder => ({ id: row.id, at: row.createdAt.toISOString(), channel: row.channel, status: row.status, byItself: row.planDay !== null, recipient: row.recipient, planDay: row.planDay, dueOn: row.dueOn?.toISOString().slice(0, 10) ?? null, readAt: row.readAt?.toISOString() ?? null, repliedAt: row.repliedAt?.toISOString() ?? null, why: letterReason(row.waProblem) })),
    /** The company writes its reminders in WhatsApp: the widget of the plan says so. */
    whatsapp: readWhatsappSetting(org?.settings).on,
    /** The old chain of letters: shown only where it was set up; while it runs the plan above is silent. */
    chain: chain === null ? null : { active: chain > 0 },
    /** The customer paid ahead («Bank», a rest left as an advance). */
    advance,
    /** What the customer said on the page of the invoice. */
    answers,
  }
}

export interface FormOffer { recentCompanies: { id: string; name: string }[]; usedProducts: string[] }

export async function loadFormOffer(orgId: string): Promise<FormOffer> {
  const [companies, products] = await Promise.all([
    prisma.invoice.findMany({ where: { organizationId: orgId, companyId: { not: null } }, orderBy: { createdAt: "desc" }, take: 60, select: { company: { select: { id: true, name: true } } } }) as Promise<{ company: { id: string; name: string } | null }[]>,
    prisma.invoiceItem.groupBy({ by: ["productId"], where: { productId: { not: null }, invoice: { organizationId: orgId } }, _count: { productId: true }, orderBy: { _count: { productId: "desc" } }, take: 6 } satisfies Prisma.InvoiceItemGroupByArgs) as unknown as Promise<{ productId: string }[]>,
  ])
  const recent = new Map<string, { id: string; name: string }>()
  for (const { company } of companies) if (company && recent.size < 6) recent.set(company.id, company)
  return { recentCompanies: [...recent.values()], usedProducts: products.map((row) => row.productId) }
}
