/**
 * A reminder of an unpaid invoice to its customer: pressed by a person («Xatırlat»), many at once («Gecikənlərə
 * xatırlat»), or on a day of the invoice's own plan (src/lib/invoices/reminder-plan.ts, off until somebody switches it on).
 *
 * The row of `invoice_reminders` is written before the letter leaves and says how it ended, so nothing is sent twice by
 * itself. Who is never written to: an invoice that is not open or has nothing left, one of a contract not in force
 * (src/lib/clm/invoice-hold.ts, checked by the letter itself), one without an address.
 *
 * Where the company writes from its own WhatsApp number (src/lib/invoices/whatsapp, off until switched on), a reminder goes
 * there first, and by letter to whoever WhatsApp cannot reach: one row, one reminder, whichever way it went. Otherwise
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
import { holdsReminders } from "@/lib/invoices/answers"
import { readStandings } from "@/lib/invoices/answers-store"
import { duePlanDay, heldByAnswer, readReminderPlan } from "@/lib/invoices/reminder-plan"
import { withLink } from "@/lib/invoices/reminder-words"
import { InvoiceMailRefusedError, sendInvoiceToClient } from "@/lib/invoices/send-invoice"
import { keepInConversation, loadReminderSender, sendReminderText, sentenceOf, valuesOf, wayOf, type LetterReason, type ReminderSender, type SendDeps } from "@/lib/invoices/whatsapp/sender"

export type RemindRefusal = "NOT_FOUND" | "NOT_OPEN" | "CONTRACT_NOT_SIGNED" | "NO_EMAIL" | "NO_PHONE" | "MAIL_NOT_CONNECTED" | "MAIL_FAILED" | "WHATSAPP_FAILED"
export type RemindOutcome = { ok: true; went?: "whatsapp" | "email"; reminderId?: string; /** It was to go in WhatsApp and went by letter. */ instead?: boolean; whatsappUrl?: string } | { ok: false; code: RemindRefusal; contractNumber?: string }

const SELECT = {
  id: true, invoiceNumber: true, status: true, balanceDue: true, currency: true, dueDate: true, contractId: true, documentLanguage: true, recipientEmail: true,
  company: { select: { id: true, name: true, email: true, phone: true } }, contact: { select: { id: true, fullName: true, email: true, phone: true } },
} satisfies Prisma.InvoiceSelect
type Asked = Prisma.InvoiceGetPayload<{ select: typeof SELECT }>

const looksLikeEmail = (value: string) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value)
const emailOf = (invoice: Asked, asked?: string) => [asked, invoice.recipientEmail, invoice.contact?.email, invoice.company?.email].map((value) => value?.trim() ?? "").find(looksLikeEmail) ?? null

interface RemindInput {
  channel: "email" | "whatsapp"; message?: string; to?: string; userId: string
  /** From the company's number and in its own text; without it WhatsApp is opened for the person to send. */
  by?: "company"
}

/** How a reminder of this invoice would go now, for the form that offers it. */
export async function reminderWay(orgId: string, invoiceId: string): Promise<{ working: boolean; way: "whatsapp" | "email"; why: LetterReason | null; sentence: string | null } | null> {
  const invoice: Asked | null = await prisma.invoice.findFirst({ where: { id: invoiceId, organizationId: orgId }, select: SELECT })
  if (!invoice) return null
  const sender = await loadReminderSender(orgId)
  const way = wayOf(sender, invoice)
  return { working: sender.state === "working", way: way.way, why: way.way === "email" ? way.why : null, sentence: way.way === "whatsapp" ? sentenceOf(sender, invoice, way.locale) : null }
}

export async function remindOfInvoice(orgId: string, invoiceId: string, input: RemindInput, deps: SendDeps = {}): Promise<RemindOutcome> {
  const invoice: Asked | null = await prisma.invoice.findFirst({ where: { id: invoiceId, organizationId: orgId }, select: SELECT })
  if (!invoice) return { ok: false, code: "NOT_FOUND" }
  if (!OPEN_INVOICE_STATUSES.includes(invoice.status) || decimalToNumber(invoice.balanceDue) <= 0) return { ok: false, code: "NOT_OPEN" }
  if (input.channel === "email") {
    const to = emailOf(invoice, input.to)
    if (!to) return { ok: false, code: "NO_EMAIL" }
    return letter(orgId, invoiceId, { to, message: input.message, sentBy: input.userId })
  }
  if (input.by === "company") return write(await loadReminderSender(orgId), invoice, { sentBy: input.userId, to: input.to }, deps)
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

interface Whose {
  sentBy?: string
  /** A day of the plan: claimed first, and claimed once. */
  plan?: { day: number; dueOn: Date }
  /** The company writes in WhatsApp and this one is a letter all the same: why. */
  why?: LetterReason | null
}

/** The row of a reminder, written before anything leaves; null — that day of the plan is already taken. */
async function claim(orgId: string, invoiceId: string, channel: "email" | "whatsapp", recipient: string, whose: Whose): Promise<string | null> {
  const id = randomUUID()
  const claimed: { count: number } = await prisma.invoiceReminder.createMany({
    data: [{ id, organizationId: orgId, invoiceId, channel, recipient, waPhone: channel === "whatsapp" ? recipient : null, waProblem: whose.why ?? null, createdAt: new Date(), sentBy: whose.sentBy ?? null, planDay: whose.plan?.day ?? null, dueOn: whose.plan?.dueOn ?? null }],
    skipDuplicates: true,
  })
  return claimed.count === 0 ? null : id
}

/** In WhatsApp where the customer can be reached there, else by letter; what Meta refuses at once goes by letter too. */
async function write(sender: ReminderSender, invoice: Asked, input: Whose & { to?: string }, deps: SendDeps = {}): Promise<RemindOutcome> {
  const { orgId, config } = sender
  const way = wayOf(sender, invoice, input.to)
  const email = emailOf(invoice)
  if (way.way === "email" || !config) return email ? letter(orgId, invoice.id, { to: email, sentBy: input.sentBy, plan: input.plan, why: way.way === "email" ? way.why : null }) : { ok: false, code: "NO_EMAIL" }
  const hold = await invoiceHeldByContract(orgId, invoice.contractId)
  if (hold) return { ok: false, code: "CONTRACT_NOT_SIGNED", contractNumber: hold.contractNumber }
  const token = await ensureInvoiceViewToken(orgId, invoice.id)
  if (!token) return { ok: false, code: "NOT_FOUND" }
  const id = await claim(orgId, invoice.id, "whatsapp", way.phone, input)
  if (!id) return { ok: false, code: "NOT_OPEN" }
  const sent = await sendReminderText(config, { to: way.phone, kind: way.kind, locale: way.locale, values: valuesOf(sender, invoice, way.locale), token, reminderId: id }, deps)
  if (sent.ok) {
    const conversationId = await keepInConversation({ ...sender, config }, invoice, { phone: way.phone, body: sentenceOf(sender, invoice, way.locale), messageId: sent.messageId })
    await prisma.invoiceReminder.updateMany({ where: { id, organizationId: orgId }, data: { waMessageId: sent.messageId, conversationId, category: sender.category(way.kind, way.locale) } })
    // Meta's «delivered» may have come first: only a row still being sent becomes «sent».
    await prisma.invoiceReminder.updateMany({ where: { id, organizationId: orgId, status: "sending" }, data: { status: "sent" } })
    return { ok: true, went: "whatsapp", reminderId: id }
  }
  console.warn("[invoice-whatsapp] not sent", sent.reason)
  return letterInstead(orgId, { id, invoiceId: invoice.id, email, reason: sent.reason })
}

/** WhatsApp did not take the message, at once or after a while: the same reminder goes by letter. */
export async function letterInstead(orgId: string, input: { id: string; invoiceId: string; email: string | null; reason: string }): Promise<RemindOutcome> {
  const own = { id: input.id, organizationId: orgId }
  if (!input.email) {
    await prisma.invoiceReminder.updateMany({ where: own, data: { status: "failed", waProblem: input.reason, error: "WHATSAPP_FAILED" } })
    return { ok: false, code: "WHATSAPP_FAILED" }
  }
  await prisma.invoiceReminder.updateMany({ where: own, data: { channel: "email", status: "sending", recipient: input.email, waProblem: input.reason } })
  const outcome = await letter(orgId, input.invoiceId, { to: input.email, claimed: input.id })
  return outcome.ok ? { ...outcome, instead: true } : outcome
}

/** The letter Meta's late refusal asks for (src/lib/invoices/whatsapp/answers.ts): the invoice may have been paid since. */
export async function letterAfterRefusal(orgId: string, reminder: { id: string; invoiceId: string }, reason: string): Promise<void> {
  const invoice: Asked | null = await prisma.invoice.findFirst({ where: { id: reminder.invoiceId, organizationId: orgId }, select: SELECT })
  const open = invoice && OPEN_INVOICE_STATUSES.includes(invoice.status) && decimalToNumber(invoice.balanceDue) > 0
  await letterInstead(orgId, { ...reminder, email: open ? emailOf(invoice) : null, reason })
}

/** The letter, and the row that says how it ended. `claimed` — the row is already there: WhatsApp was tried first. */
async function letter(orgId: string, invoiceId: string, input: Whose & { to: string; message?: string; claimed?: string }): Promise<RemindOutcome> {
  const id = input.claimed ?? await claim(orgId, invoiceId, "email", input.to, input)
  if (!id) return { ok: false, code: "NOT_OPEN" }
  const end = (status: "sent" | "failed", error?: string) => prisma.invoiceReminder.updateMany({ where: { id, organizationId: orgId }, data: { status, error: error ?? null } })
  try {
    const outcome = await sendInvoiceToClient(orgId, invoiceId, { recipientEmail: input.to, message: input.message, reminder: true })
    if (outcome.sent) { await end("sent"); return { ok: true, went: "email", reminderId: id } }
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

export interface BulkOutcome { sent: number; reminders: { invoiceId: string; reminderId: string; way: "whatsapp" | "email" }[]; failed: { invoiceId: string; code: RemindRefusal }[] }

/** «Gecikənlərə xatırlat»: one reminder an invoice, in WhatsApp or by letter; with neither it stops at the first. */
export async function remindOfMany(orgId: string, invoiceIds: readonly string[], userId: string, now = new Date(), deps: SendDeps = {}): Promise<BulkOutcome> {
  const [done, sender] = await Promise.all([remindedToday(orgId, invoiceIds, now), loadReminderSender(orgId, now)])
  const outcome: BulkOutcome = { sent: 0, reminders: [], failed: [] }
  for (const invoiceId of new Set(invoiceIds)) {
    if (done.has(invoiceId)) continue
    const invoice: Asked | null = await prisma.invoice.findFirst({ where: { id: invoiceId, organizationId: orgId }, select: SELECT })
    const open = invoice && OPEN_INVOICE_STATUSES.includes(invoice.status) && decimalToNumber(invoice.balanceDue) > 0
    const one: RemindOutcome = !invoice ? { ok: false, code: "NOT_FOUND" } : !open ? { ok: false, code: "NOT_OPEN" } : await write(sender, invoice, { sentBy: userId }, deps)
    if (one.ok) {
      outcome.sent += 1
      if (one.reminderId && one.went) outcome.reminders.push({ invoiceId, reminderId: one.reminderId, way: one.went })
      continue
    }
    outcome.failed.push({ invoiceId, code: one.code })
    // Nobody else would get a letter either; whom WhatsApp reaches still can be written to.
    if (one.code === "MAIL_NOT_CONNECTED" && sender.state !== "working") break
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
export async function runInvoicePlans(now: Date, deps: SendDeps = {}): Promise<{ organizations: number; sent: number; failed: number }> {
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
      const done = await runWithTenant(organizationId, () => plansOf(organizationId, now, today.toISOString().slice(0, 10), PASS_MAX - total.sent - total.failed, deps))
      total.sent += done.sent
      total.failed += done.failed
    } catch (error) {
      // One organization's mail or data costs the others nothing; its days are looked at again on the next pass.
      console.error("[invoice-reminders] organization failed", error instanceof Error ? error.name : typeof error)
    }
  }
  return total
}

type Planned = Asked & { dueDate: Date; reminderPlan: unknown; reminders: { planDay: number | null; dueOn: Date | null; repliedAt: Date | null }[] }

async function plansOf(orgId: string, now: Date, today: string, max: number, deps: SendDeps): Promise<{ sent: number; failed: number }> {
  const invoices: Planned[] = await prisma.invoice.findMany({
    where: { organizationId: orgId, reminderPlan: { path: ["on"], equals: true }, status: { in: OPEN_INVOICE_STATUSES }, balanceDue: { gt: 0 }, dueDate: { not: null } },
    select: { ...SELECT, reminderPlan: true, reminders: { where: { OR: [{ planDay: { not: null } }, { repliedAt: { not: null } }] }, select: { planDay: true, dueOn: true, repliedAt: true } } }, take: 2000,
  })
  const result = { sent: 0, failed: 0 }
  const [sender, stands] = await Promise.all([loadReminderSender(orgId, now), readStandings(orgId, invoices.map((invoice) => invoice.id), today)])
  let mail = true
  for (const invoice of invoices) {
    if (result.sent + result.failed >= max) break
    const plan = readReminderPlan(invoice.reminderPlan)
    // The customer answered: the CRM does not talk over a person, who says on the invoice when to go on.
    if (invoice.reminders.some((row) => heldByAnswer(plan, row.repliedAt))) continue
    // The same on the page of the invoice: «we have paid», a day that has not come yet, a question nobody has answered.
    if (holdsReminders(stands.get(invoice.id) ?? null)) continue
    const dueOn = invoice.dueDate.toISOString().slice(0, 10)
    const claimed = invoice.reminders.filter((row) => row.planDay !== null && row.dueOn?.toISOString().slice(0, 10) === dueOn).map((row) => row.planDay!)
    const day = duePlanDay(plan, dueOn, today, claimed)
    if (day === null || (wayOf(sender, invoice).way === "email" && (!mail || !emailOf(invoice)))) continue
    const chain = await prisma.journeyEnrollment.findFirst({ where: { invoiceId: invoice.id, organizationId: orgId, status: "active" }, select: { id: true } })
    if (chain) continue
    const outcome = await write(sender, invoice, { plan: { day, dueOn: new Date(`${dueOn}T00:00:00.000Z`) } }, deps)
    if (outcome.ok) result.sent += 1
    // Without mail the rest of the letters would fail alike; who is written to in WhatsApp still is.
    else if (outcome.code === "MAIL_NOT_CONNECTED") mail = false
    else if (outcome.code !== "CONTRACT_NOT_SIGNED") result.failed += 1
  }
  return result
}
