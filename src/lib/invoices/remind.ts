/**
 * A reminder of an unpaid invoice to its customer: pressed by a person («Xatırlat»), many at once («Gecikənlərə
 * xatırlat»), or on a day of the invoice's own plan (src/lib/invoices/reminder-plan.ts, off until somebody switches it on).
 *
 * The row of `invoice_reminders` is written before the letter leaves and says how it ended, so nothing is sent twice by
 * itself. Who is never written to: an invoice that is not open or has nothing left, one of a contract not in force
 * (src/lib/clm/invoice-hold.ts, checked by the letter itself), one without an address.
 *
 * WhatsApp is opened on the person's own phone or computer with the text ready (`wa.me`), as a quote is: what was sent
 * there the CRM does not see, and the history says «opened».
 */
import { randomUUID } from "node:crypto"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { whatsappDigits } from "@/lib/cpq/client-quote"
import { invoiceHeldByContract } from "@/lib/clm/invoice-hold"
import { OPEN_INVOICE_STATUSES } from "@/lib/finance/open-items"
import { organizationToday } from "@/lib/finance/today"
import { orgFieldsHaveModule } from "@/lib/org-module-check"
import { ensureInvoiceViewToken, invoicePageUrl } from "@/lib/payments/kapitalbank/invoice-checkout"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { remindedToday } from "@/lib/invoices/board-store"
import { duePlanDay, readReminderPlan } from "@/lib/invoices/reminder-plan"
import { withLink } from "@/lib/invoices/reminder-words"
import { InvoiceMailRefusedError, sendInvoiceToClient } from "@/lib/invoices/send-invoice"

export type RemindRefusal = "NOT_FOUND" | "NOT_OPEN" | "CONTRACT_NOT_SIGNED" | "NO_EMAIL" | "NO_PHONE" | "MAIL_NOT_CONNECTED" | "MAIL_FAILED"
export type RemindOutcome = { ok: true; whatsappUrl?: string } | { ok: false; code: RemindRefusal; contractNumber?: string }

const SELECT = {
  id: true, status: true, balanceDue: true, contractId: true, documentLanguage: true, recipientEmail: true,
  company: { select: { email: true, phone: true } }, contact: { select: { email: true, phone: true } },
} satisfies Prisma.InvoiceSelect
type Asked = Prisma.InvoiceGetPayload<{ select: typeof SELECT }>

const looksLikeEmail = (value: string) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value)
const emailOf = (invoice: Asked, asked?: string) => [asked, invoice.recipientEmail, invoice.contact?.email, invoice.company?.email].map((value) => value?.trim() ?? "").find(looksLikeEmail) ?? null

interface RemindInput { channel: "email" | "whatsapp"; message?: string; to?: string; userId: string }

export async function remindOfInvoice(orgId: string, invoiceId: string, input: RemindInput): Promise<RemindOutcome> {
  const invoice: Asked | null = await prisma.invoice.findFirst({ where: { id: invoiceId, organizationId: orgId }, select: SELECT })
  if (!invoice) return { ok: false, code: "NOT_FOUND" }
  if (!OPEN_INVOICE_STATUSES.includes(invoice.status) || decimalToNumber(invoice.balanceDue) <= 0) return { ok: false, code: "NOT_OPEN" }
  if (input.channel === "email") {
    const to = emailOf(invoice, input.to)
    if (!to) return { ok: false, code: "NO_EMAIL" }
    return letter(orgId, invoiceId, { to, message: input.message, sentBy: input.userId })
  }
  const hold = await invoiceHeldByContract(orgId, invoice.contractId)
  if (hold) return { ok: false, code: "CONTRACT_NOT_SIGNED", contractNumber: hold.contractNumber }
  const digits = [input.to, invoice.contact?.phone, invoice.company?.phone].map((phone) => whatsappDigits(phone ?? "")).find(Boolean)
  if (!digits) return { ok: false, code: "NO_PHONE" }
  const token = await ensureInvoiceViewToken(orgId, invoiceId)
  const text = withLink(input.message ?? "", token ? invoicePageUrl(token, invoice.documentLanguage) : null)
  await prisma.invoiceReminder.create({ data: { organizationId: orgId, invoiceId, channel: "whatsapp", status: "opened", recipient: `+${digits}`, sentBy: input.userId } })
  return { ok: true, whatsappUrl: `https://wa.me/${digits}?text=${encodeURIComponent(text)}` }
}

/** «Göndər» in WhatsApp: the page of the invoice with the person's words over it; a draft becomes «sent», as with a quote. */
export async function openInvoiceInWhatsapp(orgId: string, invoiceId: string, input: { message?: string; to?: string }): Promise<RemindOutcome> {
  const invoice: Asked | null = await prisma.invoice.findFirst({ where: { id: invoiceId, organizationId: orgId }, select: SELECT })
  if (!invoice) return { ok: false, code: "NOT_FOUND" }
  if (["cancelled", "refunded"].includes(invoice.status)) return { ok: false, code: "NOT_OPEN" }
  const hold = await invoiceHeldByContract(orgId, invoice.contractId)
  if (hold) return { ok: false, code: "CONTRACT_NOT_SIGNED", contractNumber: hold.contractNumber }
  const digits = [input.to, invoice.contact?.phone, invoice.company?.phone].map((phone) => whatsappDigits(phone ?? "")).find(Boolean)
  if (!digits) return { ok: false, code: "NO_PHONE" }
  const token = await ensureInvoiceViewToken(orgId, invoiceId)
  const text = withLink(input.message ?? "", token ? invoicePageUrl(token, invoice.documentLanguage) : null)
  await prisma.invoice.updateMany({ where: { id: invoiceId, organizationId: orgId, status: "draft" }, data: { status: "sent", sentAt: new Date() } })
  return { ok: true, whatsappUrl: `https://wa.me/${digits}?text=${encodeURIComponent(text)}` }
}

/** The letter, and the row that says how it ended. `plan` — a day of the plan: claimed first, and claimed once. */
async function letter(orgId: string, invoiceId: string, input: { to: string; message?: string; sentBy?: string; plan?: { day: number; dueOn: Date } }): Promise<RemindOutcome> {
  const id = randomUUID()
  const claimed: { count: number } = await prisma.invoiceReminder.createMany({
    data: [{ id, organizationId: orgId, invoiceId, channel: "email", recipient: input.to, sentBy: input.sentBy ?? null, planDay: input.plan?.day ?? null, dueOn: input.plan?.dueOn ?? null }],
    skipDuplicates: true,
  })
  if (claimed.count === 0) return { ok: false, code: "NOT_OPEN" }
  const end = (status: "sent" | "failed", error?: string) => prisma.invoiceReminder.updateMany({ where: { id, organizationId: orgId }, data: { status, error: error ?? null } })
  try {
    const outcome = await sendInvoiceToClient(orgId, invoiceId, { recipientEmail: input.to, message: input.message, reminder: true })
    if (outcome.sent) { await end("sent"); return { ok: true } }
    const code: RemindRefusal = outcome.code === "HELD" ? "CONTRACT_NOT_SIGNED" : outcome.code
    // Nothing left the company, so a day of the plan is given back: the mail may be connected, or the contract signed, within its grace.
    if (input.plan) await prisma.invoiceReminder.deleteMany({ where: { id, organizationId: orgId } })
    else await end("failed", code)
    return { ok: false, code, ...(outcome.code === "HELD" ? { contractNumber: outcome.hold.contractNumber } : {}) }
  } catch (error) {
    await end("failed", "MAIL_FAILED")
    if (error instanceof InvoiceMailRefusedError) return { ok: false, code: "MAIL_FAILED" }
    throw error
  }
}

export interface BulkOutcome { sent: number; failed: { invoiceId: string; code: RemindRefusal }[] }

/** «Gecikənlərə xatırlat»: by letter, one an invoice, each on its own; without mail it stops at the first. */
export async function remindOfMany(orgId: string, invoiceIds: readonly string[], userId: string, now = new Date()): Promise<BulkOutcome> {
  const done = await remindedToday(orgId, invoiceIds, now)
  const outcome: BulkOutcome = { sent: 0, failed: [] }
  for (const invoiceId of new Set(invoiceIds)) {
    if (done.has(invoiceId)) continue
    const one = await remindOfInvoice(orgId, invoiceId, { channel: "email", userId })
    if (one.ok) { outcome.sent += 1; continue }
    outcome.failed.push({ invoiceId, code: one.code })
    if (one.code === "MAIL_NOT_CONNECTED") break
  }
  return outcome
}

/** Letters of one pass: the rest go with the next, half an hour later. */
const PASS_MAX = 150
/** A customer is written to in the working part of the day, by the organization's clock. */
const FROM_HOUR = 9
const TO_HOUR = 18

/**
 * The plans of the invoices, twice an hour on the tick of `/api/cron/commitment-escalation` (its caller holds the
 * lease and the bypass). An invoice whose old reminder chain is running is left to the chain: one customer, one voice.
 */
export async function runInvoicePlans(now: Date): Promise<{ organizations: number; sent: number; failed: number }> {
  const planned: { organizationId: string }[] = await prisma.invoice.findMany({
    where: { reminderPlan: { path: ["on"], equals: true }, status: { in: OPEN_INVOICE_STATUSES }, balanceDue: { gt: 0 }, dueDate: { not: null } },
    distinct: ["organizationId"], select: { organizationId: true }, take: 1000,
  })
  const total = { organizations: 0, sent: 0, failed: 0 }
  for (const { organizationId } of planned) {
    if (total.sent + total.failed >= PASS_MAX) break
    try {
      const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true, isActive: true, plan: true, addons: true, features: true, modules: true } })
      if (!org?.isActive || !orgFieldsHaveModule(org, "finance")) continue
      const { today, hour } = organizationToday(org.settings, now)
      if (hour < FROM_HOUR || hour >= TO_HOUR) continue
      total.organizations += 1
      const done = await runWithTenant(organizationId, () => plansOf(organizationId, today.toISOString().slice(0, 10), PASS_MAX - total.sent - total.failed))
      total.sent += done.sent
      total.failed += done.failed
    } catch (error) {
      // One organization's mail or data costs the others nothing; its days are looked at again on the next pass.
      console.error("[invoice-reminders] organization failed", error instanceof Error ? error.name : typeof error)
    }
  }
  return total
}

async function plansOf(orgId: string, today: string, max: number): Promise<{ sent: number; failed: number }> {
  const invoices: (Asked & { dueDate: Date; reminderPlan: unknown; reminders: { planDay: number | null; dueOn: Date | null }[] })[] = await prisma.invoice.findMany({
    where: { organizationId: orgId, reminderPlan: { path: ["on"], equals: true }, status: { in: OPEN_INVOICE_STATUSES }, balanceDue: { gt: 0 }, dueDate: { not: null } },
    select: { ...SELECT, dueDate: true, reminderPlan: true, reminders: { where: { planDay: { not: null } }, select: { planDay: true, dueOn: true } } }, take: 2000,
  })
  const result = { sent: 0, failed: 0 }
  for (const invoice of invoices) {
    if (result.sent + result.failed >= max) break
    const dueOn = invoice.dueDate.toISOString().slice(0, 10)
    const claimed = invoice.reminders.filter((row) => row.dueOn?.toISOString().slice(0, 10) === dueOn).map((row) => row.planDay!)
    const day = duePlanDay(readReminderPlan(invoice.reminderPlan), dueOn, today, claimed)
    const to = day === null ? null : emailOf(invoice)
    if (day === null || !to) continue
    const chain = await prisma.journeyEnrollment.findFirst({ where: { invoiceId: invoice.id, organizationId: orgId, status: "active" }, select: { id: true } })
    if (chain) continue
    const outcome = await letter(orgId, invoice.id, { to, plan: { day, dueOn: new Date(`${dueOn}T00:00:00.000Z`) } })
    if (outcome.ok) result.sent += 1
    else if (outcome.code === "MAIL_NOT_CONNECTED") break
    else if (outcome.code !== "CONTRACT_NOT_SIGNED") result.failed += 1
  }
  return result
}
