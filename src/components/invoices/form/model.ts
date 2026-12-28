/** What the form of an invoice holds, how it is filled from an invoice and what it sends — for a new one and for a correction. */
import { calculateInvoiceTotals, calculateItemTotal, getPaymentTermsDays } from "@/lib/invoice-calculations"
import { typedNumber } from "@/lib/clm/contract-documents"
import { defaultInvoiceTitle } from "@/lib/invoices/default-title"
import { normalPaymentTerms } from "@/lib/invoices/payment-terms"
import { addDays, daysBetween } from "@/lib/invoices/reminder-plan"
import { normalizeTaxRate } from "@/lib/validation/numeric"

export interface FormLine { key: string; productId: string | null; name: string; description: string; quantity: string; price: string; discount: string; customFields?: Record<string, string> }
export interface FormState {
  company: { id: string; name: string } | null
  contactId: string; dealId: string; contractId: string; contractNumber: string; contractDate: string
  lines: FormLine[]
  columns: { key: string; label: string }[]
  discountType: "percentage" | "fixed"; discountValue: string
  includeVat: boolean; taxRate: number
  currency: string
  issueDate: string
  /** A term of the list, or «custom» with the day below. */
  terms: string; dueDate: string
  monthly: boolean
  title: string; voen: string; recipientEmail: string; language: string
  signerName: string; signerTitle: string
  notes: string; termsAndConditions: string; footerNote: string
}

let made = 0
export const lineKey = () => `line-${++made}`
export const emptyLine = (): FormLine => ({ key: lineKey(), productId: null, name: "", description: "", quantity: "1", price: "", discount: "" })
const figure = (value: unknown) => { const number = Number(value) || 0; return number === 0 ? "" : String(Math.round(number * 10_000) / 10_000).replace(".", ",") }

export function emptyForm(today: string, currency: string): FormState {
  return {
    company: null, contactId: "", dealId: "", contractId: "", contractNumber: "", contractDate: "", lines: [], columns: [], discountType: "percentage", discountValue: "", includeVat: false, taxRate: 0.18, currency,
    issueDate: today, terms: "net30", dueDate: addDays(today, 30), monthly: false, title: "", voen: "", recipientEmail: "", language: "az", signerName: "", signerTitle: "", notes: "", termsAndConditions: "", footerNote: "",
  }
}

/** The day a term ends on. */
export const dueOf = (issueDate: string, terms: string) => addDays(issueDate, getPaymentTermsDays(terms))

export function formOf(invoice: Record<string, unknown>, currency: string): FormState {
  const text = (key: string) => (typeof invoice[key] === "string" ? (invoice[key] as string) : "")
  const company = invoice.company as { id: string; name: string } | null
  const rate = normalizeTaxRate(Number(invoice.taxRate) || 0)
  const issueDate = text("issueDate").slice(0, 10)
  const dueDate = text("dueDate").slice(0, 10)
  const terms = normalPaymentTerms(text("paymentTerms") || "net30")
  return {
    company: company ? { id: company.id, name: company.name } : null, contactId: text("contactId"), dealId: text("dealId"), contractId: text("contractId"), contractNumber: text("contractNumber"), contractDate: text("contractDate").slice(0, 10),
    lines: ((invoice.items ?? []) as Record<string, unknown>[]).map((item) => ({
      key: lineKey(), productId: (item.productId as string | null) ?? null, name: String(item.name ?? ""), description: String(item.description ?? ""), quantity: figure(item.quantity) || "1", price: figure(item.unitPrice), discount: figure(item.discount),
      customFields: (item.customFields as Record<string, string> | null) ?? undefined,
    })),
    columns: (Array.isArray(invoice.customColumns) ? invoice.customColumns : []) as FormState["columns"],
    discountType: invoice.discountType === "fixed" ? "fixed" : "percentage", discountValue: figure(invoice.discountValue), includeVat: invoice.includeVat === true, taxRate: rate > 0 ? rate : 0.18,
    currency: text("currency") || currency, issueDate, dueDate, terms: issueDate && dueDate && dueOf(issueDate, terms) !== dueDate ? "custom" : terms, monthly: false,
    title: text("title"), voen: text("voen"), recipientEmail: text("recipientEmail"), language: text("documentLanguage") || "az", signerName: text("signerName"), signerTitle: text("signerTitle"),
    notes: text("notes"), termsAndConditions: text("termsAndConditions"), footerNote: text("footerNote"),
  }
}

/** A figure as typed; an empty cell is nothing, anything unreadable is a mistake. */
export function typed(value: string): number | null {
  const number = value.trim() ? typedNumber(value) : 0
  return number === null || Number.isNaN(number) ? null : number
}

/** The lines that go into the invoice: a row nobody has touched is not one. */
export const usedLines = (form: FormState) => form.lines.filter((line) => line.name.trim() || typed(line.price))

export function totalsOf(form: FormState) {
  const items = usedLines(form).map((line) => ({ quantity: typed(line.quantity) || 0, unitPrice: typed(line.price) || 0, discount: Math.min(100, typed(line.discount) || 0) }))
  return { ...calculateInvoiceTotals(items, form.discountType, typed(form.discountValue) || 0, form.taxRate, form.includeVat), lines: items.map(calculateItemTotal) }
}

export type FormProblem = { field: "company" | "lines" | "line" | "discount" | "due"; code: string; line?: string }

/** What stands between the form and an invoice, in the order of the page. */
export function formProblems(form: FormState): FormProblem[] {
  const out: FormProblem[] = []
  if (!form.company) out.push({ field: "company", code: "company" })
  const lines = usedLines(form)
  if (lines.length === 0) out.push({ field: "lines", code: "lines" })
  for (const line of lines) {
    const quantity = typed(line.quantity)
    const discount = typed(line.discount)
    if (!line.name.trim()) out.push({ field: "line", line: line.key, code: "name" })
    else if (quantity === null || quantity < 0.01) out.push({ field: "line", line: line.key, code: "quantity" })
    else if (typed(line.price) === null || typed(line.price)! < 0) out.push({ field: "line", line: line.key, code: "price" })
    else if (discount === null || discount < 0 || discount > 100) out.push({ field: "line", line: line.key, code: "discount" })
  }
  const discount = typed(form.discountValue)
  if (discount === null || discount < 0 || (form.discountType === "percentage" && discount > 100) || (form.discountType === "fixed" && lines.length > 0 && discount > totalsOf({ ...form, discountValue: "" }).subtotal)) out.push({ field: "discount", code: "wholeDiscount" })
  if (!form.dueDate || form.dueDate < form.issueDate) out.push({ field: "due", code: "due" })
  return out
}

/** The invoice as the route takes it. `correction` — null for an emptied field: the server keeps what it is not sent. */
export function invoiceBody(form: FormState, correction: boolean): Record<string, unknown> {
  const maybe = (value: string) => value.trim() || (correction ? null : undefined)
  const lines = usedLines(form)
  const used = form.columns.filter((column) => column.label.trim())
  return {
    title: form.title.trim() || defaultInvoiceTitle(form.language, form.issueDate), companyId: form.company?.id, contactId: maybe(form.contactId), dealId: maybe(form.dealId), contractId: maybe(form.contractId),
    contractNumber: maybe(form.contractNumber), contractDate: maybe(form.contractDate), currency: form.currency, issueDate: form.issueDate, dueDate: form.dueDate, paymentTerms: form.terms, paymentTermsDays: form.terms === "custom" ? daysBetween(form.issueDate, form.dueDate) : correction ? null : undefined,
    voen: maybe(form.voen), recipientEmail: maybe(form.recipientEmail), documentLanguage: form.language, signerName: maybe(form.signerName), signerTitle: maybe(form.signerTitle),
    notes: maybe(form.notes), termsAndConditions: maybe(form.termsAndConditions), footerNote: maybe(form.footerNote),
    discountType: form.discountType, discountValue: typed(form.discountValue) || 0, includeVat: form.includeVat, taxRate: form.includeVat ? form.taxRate : 0,
    ...(correction ? { customColumns: used } : { status: "draft", ...(used.length > 0 ? { customColumns: used } : {}) }),
    items: lines.map((line, index) => ({
      productId: line.productId ?? undefined, name: line.name.trim(), description: line.description, quantity: typed(line.quantity) || 1, unitPrice: typed(line.price) || 0, discount: typed(line.discount) || 0, sortOrder: index,
      customFields: line.customFields && Object.keys(line.customFields).length > 0 ? line.customFields : undefined,
    })),
  }
}

/**
 * «Hər ay təkrarlansın»: the same lines from the same day of the next month, as drafts — the person sends them. An invoice nobody
 * named is called by its first line: its own title carries today's date, and every later month would have carried it too.
 */
export function monthlyBody(form: FormState): Record<string, unknown> {
  const { items, title, companyId, contactId, dealId, contractId, currency, includeVat, taxRate, voen, notes, termsAndConditions, recipientEmail } = invoiceBody(form, false)
  const [year, month, day] = form.issueDate.split("-").map(Number)
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const startDate = new Date(Date.UTC(year, month, Math.min(day, last))).toISOString().slice(0, 10)
  const named = form.title.trim() || (items as { name?: string }[])[0]?.name || ""
  return {
    title: named || title, titleTemplate: named ? `${named} — {month} {year}` : undefined, companyId, contactId, dealId, contractId, frequency: "monthly", intervalCount: 1, startDate, dayOfMonth: day,
    currency, includeVat, taxRate, voen, notes, termsAndConditions, recipientEmail, paymentTerms: form.terms === "custom" ? "net30" : form.terms, autoSend: false,
    items: (items as Record<string, unknown>[]).map(({ customFields: _own, ...item }) => item),
  }
}
