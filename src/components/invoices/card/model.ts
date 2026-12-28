/** The invoice as `GET /api/v1/invoices/[id]` answers it, and what its page says of it. Pure, so the tests ask the same. */
import type { AdvanceSeen } from "@/lib/finance/types"
import { standing, type InvoiceAnswer, type Standing } from "@/lib/invoices/answers"
import { groupOf, type BoardGroup } from "@/lib/invoices/board"
import type { InvoiceSeller, SentReminder } from "@/lib/invoices/screen-data"
import { daysBetween, heldByAnswer, readReminderPlan } from "@/lib/invoices/reminder-plan"
import type { ReminderChat } from "@/lib/invoices/whatsapp/chat"
import { vatPercent } from "@/lib/invoices/vat-rate"
import type { SheetInvoice } from "../invoice-sheet"

export interface CardPayment { id: string; amount: number; paymentMethod: string; paymentDate: string; reference: string | null; notes: string | null; createdAt: string }
export interface CardInvoice {
  id: string; invoiceNumber: string; title: string | null; status: string; currency: string; documentLanguage: string | null
  issueDate: string; dueDate: string | null; sentAt: string | null; viewedAt: string | null; paidAt: string | null; createdAt: string
  subtotal: number; discountAmount: number; taxRate: number; taxAmount: number; includeVat: boolean; totalAmount: number; paidAmount: number; balanceDue: number
  paymentTerms: string | null; notes: string | null; termsAndConditions?: string | null; footerNote?: string | null; recipientEmail: string | null; recipientName: string | null; voen: string | null
  company: { id: string; name: string; email?: string | null; phone?: string | null } | null
  contact: { id: string; fullName: string; email: string | null; phone: string | null } | null
  deal: { id: string; name: string } | null
  contract?: { id: string; title: string; contractNumber: string } | null
  items: { id: string; productId?: string | null; name: string; description: string | null; quantity: number; unitPrice: number; discount: number; total: number }[]
  payments: CardPayment[]
  reminderPlan: unknown
  seller?: InvoiceSeller
  reminders?: SentReminder[]
  chain?: { active: boolean } | null
  planForNew?: boolean
  /** The company writes its reminders from its own WhatsApp number. */
  whatsapp?: boolean
  advance?: AdvanceSeen | null
  /** What the customer said on the page of the invoice, the newest first. */
  answers?: InvoiceAnswer[]
  /** The organization's own day. */
  today?: string
}

export interface CardState { group: BoardGroup; late: number | null; customer: string | null; person: string | null; phone: string | null; email: string | null }

export function cardState(invoice: CardInvoice): CardState {
  const today = invoice.today ?? new Date().toLocaleDateString("en-CA")
  const late = invoice.dueDate ? daysBetween(invoice.dueDate.slice(0, 10), today) : null
  const { company, contact } = invoice
  return {
    group: groupOf(invoice.status, invoice.balanceDue, Math.max(0, late ?? 0)), late,
    customer: company?.name ?? contact?.fullName ?? (invoice.recipientName?.trim() || null), person: company ? contact?.fullName ?? null : null,
    phone: contact?.phone || company?.phone || null, email: invoice.recipientEmail || contact?.email || company?.email || null,
  }
}

/** The customer's answer to a reminder that nobody has decided about yet. The words — only when the reader may see them. */
export interface CardAnswer { at: string; text: string | null; person: string | null; conversationId: string | null }
export function cardAnswer(invoice: CardInvoice, chat: ReminderChat | null): CardAnswer | null {
  const plan = readReminderPlan(invoice.reminderPlan)
  const at = (invoice.reminders ?? []).map((one) => one.repliedAt).filter((one): one is string => !!one && heldByAnswer(plan, one)).sort().at(-1)
  if (!at) return null
  const last = chat?.messages.at(-1)
  // Nothing is planned here and the customer has been answered: there is nothing left to do about it.
  if (!plan.on && last?.own && last.at > at) return null
  const said = chat?.messages.filter((message) => !message.own).at(-1)
  return { at: said?.at ?? at, text: said?.text || null, person: chat?.person ?? null, conversationId: chat?.conversationId ?? null }
}

/** What the customer said on the page of the invoice and nobody has acted on yet. */
export function cardStanding(invoice: CardInvoice, group: BoardGroup): Standing | null {
  const paidAt = invoice.payments.map((one) => one.createdAt).filter(Boolean).sort().at(-1) ?? null
  const now = standing(invoice.answers, { today: invoice.today ?? new Date().toLocaleDateString("en-CA"), paidAt })
  // A paid invoice may still be asked about; of the money there is nothing more to say.
  return group === "late" || group === "wait" || (group === "paid" && now?.answer.kind === "question") ? now : null
}

/** Which of «Qaralama → Göndərilib → Müştəri açıb → Ödənilib» the invoice has reached. */
export const cardStage = (invoice: CardInvoice, group: BoardGroup): 0 | 1 | 2 | 3 => (group === "draft" ? 0 : group === "paid" ? 3 : invoice.viewedAt ? 2 : 1)

export const sheetOf = (invoice: CardInvoice, customer: string | null): SheetInvoice => ({
  number: invoice.invoiceNumber, language: invoice.documentLanguage, customer, customerVoen: invoice.voen, issueDate: invoice.issueDate, dueDate: invoice.dueDate, currency: invoice.currency,
  lines: invoice.items, subtotal: invoice.subtotal, discount: invoice.discountAmount, vat: invoice.taxAmount > 0 ? vatPercent(invoice.taxRate) : null, tax: invoice.taxAmount, total: invoice.totalAmount, notes: invoice.notes, terms: invoice.termsAndConditions, footer: invoice.footerNote,
})
