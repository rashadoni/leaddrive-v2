/**
 * «Gecikənlərə xatırlat»: whom to write to at once, how each reminder would go, and how those just sent stand.
 * Runs in the tenant scope of the route.
 */
import { prisma } from "@/lib/prisma"
import type { BoardRow } from "@/lib/invoices/board"
import { holdsReminders } from "@/lib/invoices/answers"
import { readStandings } from "@/lib/invoices/answers-store"
import { loadLateToRemind } from "@/lib/invoices/board-store"
import { organizationToday } from "@/lib/finance/today"
import { heldByAnswer, putOff, readReminderPlan } from "@/lib/invoices/reminder-plan"
import { templatePriceUsd } from "@/lib/whatsapp-price"
import { loadReminderSender, sentenceOf, wayOf, type LetterReason, type WrittenInvoice } from "@/lib/invoices/whatsapp/sender"

export interface LateRow extends BoardRow {
  way: "whatsapp" | "email"
  why: LetterReason | null
  /** The customer answered — an earlier reminder, or on the page of the invoice — and nobody decided yet: not ticked by itself. */
  answered: boolean
  /** The customer answered and a person decided: the day to write again (YYYY-MM-DD), or `never`. Not ticked by itself either. */
  putOff: string | null
}
export interface WhomToRemind { rows: LateRow[]; /** The company writes in WhatsApp. */ working: boolean; priceUsd: number; /** The message of the first who gets it. */ sentence: string | null }

export async function loadWhomToRemind(orgId: string, now = new Date()): Promise<WhomToRemind> {
  const [late, sender, org] = await Promise.all([loadLateToRemind(orgId, now), loadReminderSender(orgId, now), prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })])
  const today = organizationToday(org?.settings, now).today.toISOString().slice(0, 10)
  const own: (WrittenInvoice & { reminderPlan: unknown; reminders: { repliedAt: Date | null }[] })[] = late.length === 0 ? [] : await prisma.invoice.findMany({
    where: { organizationId: orgId, id: { in: late.map((row) => row.id) } },
    select: {
      id: true, invoiceNumber: true, balanceDue: true, currency: true, dueDate: true, documentLanguage: true, reminderPlan: true,
      company: { select: { id: true, name: true, phone: true } }, contact: { select: { id: true, fullName: true, phone: true } }, reminders: { where: { repliedAt: { not: null } }, select: { repliedAt: true } },
    },
  })
  const byId = new Map(own.map((invoice) => [invoice.id, invoice]))
  const stands = await readStandings(orgId, late.map((row) => row.id), today)
  let sentence: string | null = null, category = "UTILITY"
  const rows = late.map((row): LateRow => {
    const invoice = byId.get(row.id)
    if (!invoice) return { ...row, way: "email", why: null, answered: false, putOff: null }
    const plan = readReminderPlan(invoice.reminderPlan)
    const way = wayOf(sender, invoice)
    if (way.way === "whatsapp" && !sentence) { sentence = sentenceOf(sender, invoice, way.locale); category = sender.category(way.kind, way.locale) }
    return { ...row, way: way.way, why: way.way === "email" ? way.why : null, answered: holdsReminders(stands.get(row.id) ?? null) || invoice.reminders.some((one) => heldByAnswer(plan, one.repliedAt)), putOff: invoice.reminders.map((one) => putOff(plan, one.repliedAt, today)).find(Boolean) ?? null }
  })
  return { rows, working: sender.state === "working", priceUsd: templatePriceUsd(category), sentence }
}

export interface ReminderStatus { id: string; status: string; channel: string }
export async function reminderStatuses(orgId: string, ids: readonly string[]): Promise<ReminderStatus[]> {
  return prisma.invoiceReminder.findMany({ where: { organizationId: orgId, id: { in: [...ids] } }, select: { id: true, status: true, channel: true } })
}
