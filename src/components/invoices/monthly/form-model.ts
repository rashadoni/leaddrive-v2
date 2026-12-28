/** What the form of an invoice that writes itself holds, how it is filled from a schedule and what it sends. Pure. */
import { typedNumber } from "@/lib/clm/contract-documents"
import { calculateInvoiceTotals, calculateItemTotal } from "@/lib/invoice-calculations"
import { normalPaymentTerms } from "@/lib/invoices/payment-terms"
import { comingRuns, invoiceTerms, isoOf, nextAfterChange, ofMonths, type RunRule } from "@/lib/invoices/schedule"
import { normalizeTaxRate } from "@/lib/validation/numeric"
import { lineKey, type FormLine, type FormProblem } from "../form/model"

export const FREQUENCIES = ["weekly", "monthly", "quarterly", "yearly"] as const
export type UntilKind = "always" | "day" | "count"

export interface MonthlyForm {
  company: { id: string; name: string } | null
  lines: FormLine[]
  currency: string
  includeVat: boolean
  taxRate: number
  voen: string
  frequency: string
  interval: number
  /** The day of the month, 31 — its last day; for a schedule of weeks — the day of the week, 1 is Monday. */
  day: number
  weekday: number
  /** The first invoice, when a person has named it; null — the nearest such day. */
  first: string | null
  terms: string
  sends: boolean
  email: string
  until: UntilKind
  endDate: string
  count: string
  title: string
  notes: string
  termsAndConditions: string
}

/** A schedule as its route gives it. */
export interface StoredRule {
  id: string; title: string; titleTemplate: string | null; companyId: string | null; frequency: string; intervalCount: number; startDate: string; endDate: string | null; nextRunDate: string | null; lastRunDate: string | null
  totalGenerated: number; maxOccurrences: number | null; isActive: boolean; currency: string; includeVat: boolean; taxRate: number; voen: string | null; paymentTerms: string; notes: string | null; termsAndConditions: string | null
  recipientEmail: string | null; autoSend: boolean; dayOfMonth: number | null; skippedDays?: string[]; nextPrices?: unknown
  invoices?: { recurringRunAt: string | null }[]
  items: { id: string; productId: string | null; name: string; description: string | null; quantity: number; unitPrice: number; discount: number; sortOrder: number }[]
}

/** The day of its last invoice, as the server reads it. */
const lastRunOf = (rule: StoredRule) => (rule.invoices ?? []).flatMap((one) => one.recurringRunAt ?? []).sort().at(-1) ?? rule.lastRunDate

const at = (day: string) => new Date(`${day}T00:00:00.000Z`)
const DAY_MS = 86_400_000
const weekdayOf = (day: string) => at(day).getUTCDay() || 7
const cell = (value: number) => (value ? String(Math.round(value * 10_000) / 10_000).replace(".", ",") : "")

export const emptyMonthly = (today: string, currency: string): MonthlyForm => ({
  company: null, lines: [], currency, includeVat: false, taxRate: 0.18, voen: "", frequency: "monthly", interval: 1, day: 1, weekday: weekdayOf(today), first: null, terms: "net15",
  sends: false, email: "", until: "always", endDate: "", count: "", title: "", notes: "", termsAndConditions: "",
})

export function formOfRule(rule: StoredRule, companyName: string | null): MonthlyForm {
  const start = rule.startDate.slice(0, 10)
  const rate = normalizeTaxRate(Number(rule.taxRate) || 0)
  return {
    company: rule.companyId ? { id: rule.companyId, name: companyName ?? "" } : null,
    lines: [...rule.items].sort((a, b) => a.sortOrder - b.sortOrder).map((item) => ({ key: lineKey(), productId: item.productId, name: item.name, description: item.description ?? "", quantity: cell(Number(item.quantity)) || "1", price: cell(Number(item.unitPrice)), discount: cell(Number(item.discount)) })),
    currency: rule.currency, includeVat: rule.includeVat, taxRate: rate > 0 ? rate : 0.18, voen: rule.voen ?? "", frequency: rule.frequency, interval: Math.max(1, rule.intervalCount), day: rule.dayOfMonth ?? Number(start.slice(8)), weekday: weekdayOf(start),
    first: rule.totalGenerated === 0 ? start : null, terms: rule.paymentTerms || "net30", sends: rule.autoSend, email: rule.recipientEmail ?? "",
    until: rule.maxOccurrences ? "count" : rule.endDate ? "day" : "always", endDate: rule.endDate?.slice(0, 10) ?? "", count: rule.maxOccurrences ? String(rule.maxOccurrences) : "",
    title: rule.title, notes: rule.notes ?? "", termsAndConditions: rule.termsAndConditions ?? "",
  }
}

/** The nearest three days the first invoice may stand on. */
export function firstDays(form: Pick<MonthlyForm, "frequency" | "day" | "weekday">, today: string): string[] {
  if (ofMonths(form.frequency)) {
    const [year, month] = today.split("-").map(Number)
    const days = [0, 1, 2, 3].map((shift) => { const last = new Date(Date.UTC(year, month + shift, 0)).getUTCDate(); return isoOf(new Date(Date.UTC(year, month - 1 + shift, Math.min(form.day, last)))) })
    return days.filter((day) => day >= today).slice(0, 3)
  }
  const week = form.frequency === "weekly"
  const away = week ? (form.weekday - weekdayOf(today) + 7) % 7 : 0
  return [0, 1, 2].map((shift) => isoOf(new Date(at(today).getTime() + (away + shift * (week ? 7 : 1)) * DAY_MS)))
}

/** Where the schedule counts from: the named day, else the nearest one. */
export const startOf = (form: MonthlyForm, today: string): string => form.first ?? firstDays(form, today)[0]

/** The invoices ahead, as the finance job will make them. */
export function daysAhead(form: MonthlyForm, today: string, rule: StoredRule | null, take = 4): string[] {
  const same = !!rule && rule.totalGenerated > 0
  const moved = same && scheduleMoved(form, rule)
  const start = same && !(moved && !ofMonths(form.frequency)) ? rule.startDate.slice(0, 10) : startOf(form, today)
  const count = form.until === "count" && /^\d{1,4}$/.test(form.count.trim()) ? Number(form.count) : null
  const schedule: RunRule = {
    startDate: at(start), frequency: form.frequency, intervalCount: form.interval, dayOfMonth: ofMonths(form.frequency) ? form.day : null, endDate: form.until === "day" && form.endDate ? at(form.endDate) : null,
    skippedDays: moved ? [] : rule?.skippedDays ?? [], isActive: true, nextRunDate: null, maxOccurrences: count, totalGenerated: rule?.totalGenerated ?? 0,
  }
  const last = rule ? lastRunOf(rule) : null
  // Stopped, moved or finished: the server counts its next day from today.
  const anew = moved || (!!rule && (!rule.isActive || !rule.nextRunDate))
  const next = !same ? at(start) : anew && last ? nextAfterChange(schedule, new Date(last), at(today)) : rule.nextRunDate ? new Date(rule.nextRunDate) : null
  if (!next) return []
  return comingRuns({ ...schedule, nextRunDate: next }, take).map(isoOf)
}

/** Its days are others than the schedule had. */
export function scheduleMoved(form: MonthlyForm, rule: StoredRule): boolean {
  if (form.frequency !== rule.frequency || form.interval !== Math.max(1, rule.intervalCount)) return true
  return ofMonths(form.frequency) ? form.day !== (rule.dayOfMonth ?? Number(rule.startDate.slice(8, 10))) : form.frequency === "weekly" && form.weekday !== weekdayOf(rule.startDate.slice(0, 10))
}

const typed = (value: string) => { const number = value.trim() ? typedNumber(value) : 0; return number === null || Number.isNaN(number) ? null : number }
export const usedOf = (form: Pick<MonthlyForm, "lines">) => form.lines.filter((line) => line.name.trim() || typed(line.price))
const itemsOf = (form: Pick<MonthlyForm, "lines">) => usedOf(form).map((line) => ({ quantity: typed(line.quantity) || 0, unitPrice: typed(line.price) || 0, discount: Math.min(100, typed(line.discount) || 0) }))
export function monthlyTotals(form: MonthlyForm) {
  const items = itemsOf(form)
  return { ...calculateInvoiceTotals(items, "percentage", 0, form.taxRate, form.includeVat), lines: items.map(calculateItemTotal) }
}

/** How many of them there are in a year. */
export const aYear = (form: Pick<MonthlyForm, "frequency" | "interval">) => ({ daily: 365, weekly: 52, monthly: 12, quarterly: 4, yearly: 1 }[form.frequency] ?? 12) / Math.max(1, form.interval)

export type MonthlyProblem = FormProblem | { field: "day" | "email" | "until"; code: string; line?: undefined }
export const mailRight = (value: string) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/.test(value.trim())

/** What stands between the form and a schedule, in the order of the page. */
export function monthlyProblems(form: MonthlyForm, today: string, rule: StoredRule | null): MonthlyProblem[] {
  const out: MonthlyProblem[] = []
  if (!form.company) out.push({ field: "company", code: "company" })
  const lines = usedOf(form)
  if (lines.length === 0) out.push({ field: "lines", code: "lines" })
  for (const line of lines) {
    const [quantity, price, discount] = [typed(line.quantity), typed(line.price), typed(line.discount)]
    if (!line.name.trim()) out.push({ field: "line", line: line.key, code: "name" })
    else if (quantity === null || quantity < 0.01) out.push({ field: "line", line: line.key, code: "quantity" })
    else if (price === null || price < 0) out.push({ field: "line", line: line.key, code: "price" })
    else if (discount === null || discount < 0 || discount > 100) out.push({ field: "line", line: line.key, code: "discount" })
  }
  if (ofMonths(form.frequency) && !(Number.isInteger(form.day) && form.day >= 1 && form.day <= 31)) out.push({ field: "day", code: "day" })
  if (form.sends ? !mailRight(form.email) : !!form.email.trim() && !mailRight(form.email)) out.push({ field: "email", code: "email" })
  if (form.until === "day" && (!form.endDate || form.endDate < (daysAhead({ ...form, until: "always" }, today, rule, 1)[0] ?? today))) out.push({ field: "until", code: "wrongDay" })
  if (form.until === "count" && !(/^\d{1,4}$/.test(form.count.trim()) && Number(form.count) > (rule?.totalGenerated ?? 0))) out.push({ field: "until", code: "wrongCount" })
  return out
}

/** The lines as they are now are not the schedule's own: a price written down for a month ahead goes with them. */
export function linesChanged(form: MonthlyForm, rule: StoredRule): boolean {
  const now = JSON.stringify(bodyLines(form))
  return now !== JSON.stringify(bodyLines(formOfRule(rule, null)))
}
const bodyLines = (form: Pick<MonthlyForm, "lines">) => usedOf(form).map((line, index) => ({ productId: line.productId, name: line.name.trim(), description: line.description.trim() || null, quantity: typed(line.quantity) || 1, unitPrice: typed(line.price) || 0, discount: typed(line.discount) || 0, sortOrder: index }))

const TAIL = " — {month} {year}"
export function monthlyBodyOf(form: MonthlyForm, today: string, rule: StoredRule | null): Record<string, unknown> {
  const items = bodyLines(form)
  const title = form.title.trim() || items[0]?.name || ""
  // «Dəstək — {month} {year}» follows its name; a pattern somebody wrote by hand stays theirs.
  const titleTemplate = !rule ? `${title}${TAIL}` : rule.titleTemplate === `${rule.title}${TAIL}` ? `${title}${TAIL}` : rule.titleTemplate
  const months = ofMonths(form.frequency)
  const common = {
    title, titleTemplate, companyId: form.company?.id ?? null, currency: form.currency, includeVat: form.includeVat, taxRate: form.includeVat ? form.taxRate : 0, voen: form.voen.trim() || null, paymentTerms: form.terms,
    notes: form.notes.trim() || null, termsAndConditions: form.termsAndConditions.trim() || null, recipientEmail: form.email.trim() || null, autoSend: form.sends,
    endDate: form.until === "day" ? form.endDate : null, maxOccurrences: form.until === "count" ? Number(form.count) : null,
  }
  if (!rule) return { ...common, frequency: form.frequency, intervalCount: form.interval, startDate: startOf(form, today), dayOfMonth: months ? form.day : null, items }
  // The days are sent only when they were changed: the server counts the next one anew from them.
  const moved = scheduleMoved(form, rule)
  const start = rule.totalGenerated === 0 ? startOf(form, today) : moved && !months ? firstDays(form, today)[0] : null
  return {
    ...common, ...(moved ? { frequency: form.frequency, intervalCount: form.interval, dayOfMonth: months ? form.day : null } : {}), ...(start && start !== rule.startDate.slice(0, 10) ? { startDate: start } : {}),
    ...(linesChanged(form, rule) ? { items } : {}),
    // One that had made its last invoice goes on when it is given more to do.
    ...(!rule.isActive && !rule.nextRunDate && daysAhead(form, today, rule, 1).length > 0 ? { isActive: true } : {}),
  }
}

export const termDays = (terms: string): number => { const read = invoiceTerms(terms); return read.paymentTermsDays ?? ({ due_on_receipt: 0, net15: 15, net30: 30, net45: 45, net60: 60 }[normalPaymentTerms(read.paymentTerms)] ?? 30) }
