/**
 * A recurring invoice made by itself, on its own day (owner 2026-12-15, «Да, начни»; «Выбор в шаблоне» to sending).
 * Until this day nothing ran a schedule: an invoice appeared only when somebody pressed «Generate» on the page.
 *
 *  - The finance job (every six hours) makes, for each schedule, the invoice of every day that came — the
 *    organization's day — as a draft dated that day. A day missed (the job stood, the schedule was set in the past) is
 *    made as well, at most the last `MAX_RUNS_BACK`; older ones are passed over.
 *  - «Send to the customer at once» (`autoSend`, off unless ticked) sends the invoice of a day that has just come, the
 *    same way «Send» does (src/lib/invoices/send-invoice.ts): a contract not in force keeps it. An invoice of a missed
 *    day stays a draft — a month-old invoice does not go to a customer by itself. What did not go stays a draft, and the
 *    person is told why.
 *  - One invoice a day of a schedule: the schedule's row is locked while it is made and the invoice carries its day
 *    (`recurringRunAt`, unique with the schedule) — the job and the button pressed at once make one.
 */
import type { Prisma } from "@prisma/client"
import { planForNewInvoice } from "@/lib/invoices/reminder-default"
import { prisma } from "@/lib/prisma"
import { generateInvoiceNumber } from "@/lib/invoice-number"
import { calculateDueDate, calculateInvoiceTotals, calculateItemTotal } from "@/lib/invoice-calculations"
import { formatMonthYear } from "@/lib/invoice-templates"
import { organizationToday } from "@/lib/finance/today"
import { sendInvoiceToClient } from "@/lib/invoices/send-invoice"
import { createNotification } from "@/lib/notifications"
import { readersLanguages } from "@/lib/notifications/notify-in-language"
import { recurringInvoiceNotice, type RecurringSendProblem } from "@/lib/notifications/crm-notice-text"
import { checkPermission } from "@/lib/permissions"
import crypto from "crypto"

export const RECURRING_FREQUENCIES = ["daily", "weekly", "monthly", "quarterly", "yearly"] as const
/** A schedule that stood longer than this many of its days gets only the last of them. */
export const MAX_RUNS_BACK = 12
/** An invoice of a day further back than this does not send itself. */
export const SEND_WITHIN_DAYS = 2

export interface Schedule {
  startDate: Date
  frequency: string
  intervalCount: number
  /** For month-based schedules: the day of the month, the shorter months taking their last day. */
  dayOfMonth: number | null
  endDate: Date | null
}

const DAY = 86_400_000
const utcDay = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
const MONTHS_A_STEP: Record<string, number> = { monthly: 1, quarterly: 3, yearly: 12 }
/** The longest a step of each schedule can be, in days. */
const DAYS_A_STEP: Record<string, number> = { daily: 1, weekly: 7, monthly: 31, quarterly: 93, yearly: 366 }

/**
 * The days of a schedule, from its start, up to `until` (inclusive). Counted from the start each time, not from the last
 * day: 31 January, monthly, is then 28 February and 31 March — not 28 March.
 */
export function scheduleDays(schedule: Schedule, until: Date, limit = 5000): Date[] {
  const start = utcDay(schedule.startDate)
  const end = schedule.endDate ? utcDay(schedule.endDate) : null
  const last = end && end < until ? end : until
  const step = Math.max(1, schedule.intervalCount || 1)
  const days: Date[] = []
  const months = MONTHS_A_STEP[schedule.frequency]
  for (let k = 0; days.length < limit; k++) {
    let day: Date
    if (months) {
      const total = start.getUTCMonth() + k * step * months
      const year = start.getUTCFullYear() + Math.floor(total / 12)
      const month = ((total % 12) + 12) % 12
      const wanted = schedule.dayOfMonth ?? start.getUTCDate()
      day = new Date(Date.UTC(year, month, Math.min(wanted, daysIn(year, month))))
      if (day < start) continue
    } else {
      day = new Date(start.getTime() + k * step * (schedule.frequency === "weekly" ? 7 : 1) * DAY)
    }
    if (day > last) break
    days.push(day)
  }
  return days
}

/** The schedule's first day after `after`, or null when it has ended. */
export function nextScheduleDay(schedule: Schedule, after: Date): Date | null {
  const horizon = new Date(utcDay(after).getTime() + ((DAYS_A_STEP[schedule.frequency] ?? 31) * Math.max(1, schedule.intervalCount || 1) + 1) * DAY)
  return scheduleDays(schedule, horizon).find((day) => day > after) ?? null
}

/**
 * What a schedule owes by `today`: its days from `nextRunDate` on, the newest `MAX_RUNS_BACK` of them, and no more than
 * `left` (what `maxOccurrences` still allows). `next` is the day after the last one owed.
 */
export function owedDays(schedule: Schedule, nextRunDate: Date | null, today: Date, left: number | null) {
  const from = utcDay(nextRunDate ?? schedule.startDate)
  const all = scheduleDays(schedule, today).filter((day) => day >= from)
  const recent = all.slice(-MAX_RUNS_BACK)
  const due = left === null ? recent : recent.slice(0, Math.max(0, left))
  const lastOwed = all.at(-1) ?? null
  return { due, passedOver: all.length - recent.length, next: nextScheduleDay(schedule, lastOwed ?? new Date(from.getTime() - DAY)) }
}

/** The day a schedule resumes from when it is turned back on: its first day from today — what came while off is not owed. */
export function resumeDay(schedule: Schedule, today: Date): Date | null {
  return nextScheduleDay(schedule, new Date(utcDay(today).getTime() - DAY))
}

/**
 * A schedule's payment terms as an invoice's. Until 2026-12-15 the schedule form wrote «net_15» while every invoice
 * reads «net15», so its invoices fell to the default 30 days whatever was chosen; a schedule saved so is read here.
 * «net_7» had no invoice spelling at all: it becomes «custom» with its 7 days.
 */
export function invoiceTerms(raw: string | null | undefined): { paymentTerms: string; paymentTermsDays: number | null } {
  const terms = (raw ?? "").trim() || "net30"
  const net = /^net_?(\d{1,3})$/.exec(terms)
  if (!net) return { paymentTerms: terms, paymentTermsDays: null }
  const days = Number(net[1])
  return [15, 30, 45, 60].includes(days) ? { paymentTerms: `net${days}`, paymentTermsDays: null } : { paymentTerms: "custom", paymentTermsDays: days }
}


/**
 * «IT xidmətləri — {month} {year} №{number}» for the invoice of a day, in the organization's language: until
 * 2026-12-15 the month was always Azerbaijani and capitalised — «Logistika xidməti — Dekabr 2026» in a Russian
 * company too. Mid-title a month is small in az and ru, as it is written there; English keeps its capital.
 */
export function invoiceTitle(template: string | null, title: string, day: Date, number: number, language = "az"): string {
  if (!template) return title
  const lang = ["az", "ru", "en"].includes(language) ? language : "az"
  // The 15th: the same month on any server clock.
  const [named, yearStr] = formatMonthYear(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 15)), lang).split(" ")
  const monthName = lang === "en" ? named : named?.toLocaleLowerCase(lang === "az" ? "az" : "ru")
  return template
    .replace(/\{month\}/gi, monthName || "")
    .replace(/\{year\}/gi, yearStr || String(day.getUTCFullYear()))
    .replace(/\{number\}/gi, String(number))
}

export interface IssuedInvoice {
  recurringId: string
  invoiceId: string
  invoiceNumber: string
  company: string | null
  status: "generated" | "sent" | "send_failed"
  problem?: RecurringSendProblem
}

type Template = Prisma.RecurringInvoiceGetPayload<{ include: { items: true } }>

/** Every schedule of the organization that has a day due: its invoices made, sent where asked, the person told. */
export async function issueRecurringInvoices(orgId: string, now: Date = new Date()): Promise<IssuedInvoice[]> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  if (!org) return []
  const today = organizationToday(org.settings, now).today
  const language = String((org.settings as { language?: unknown } | null)?.language ?? "az")
  const due = await prisma.recurringInvoice.findMany({
    where: { organizationId: orgId, isActive: true, OR: [{ nextRunDate: { lte: today } }, { nextRunDate: null, startDate: { lte: today } }] },
    select: { id: true },
  })
  const issued: IssuedInvoice[] = []
  for (const { id } of due) {
    try {
      issued.push(...await issueOne(orgId, id, today, now, language))
    } catch (error) {
      // One schedule's error is its own: the others still get their invoices.
      console.error(`[recurring-invoices] ${orgId}/${id} failed:`, error)
    }
  }
  return issued
}

async function issueOne(orgId: string, recurringId: string, today: Date, now: Date, language: string): Promise<IssuedInvoice[]> {
  const made = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT "id" FROM "recurring_invoices" WHERE "id" = ${recurringId} AND "organizationId" = ${orgId} FOR NO KEY UPDATE`
    const rec: Template | null = await tx.recurringInvoice.findFirst({ where: { id: recurringId, organizationId: orgId, isActive: true }, include: { items: true } })
    if (!rec) return null
    const left = rec.maxOccurrences ? rec.maxOccurrences - rec.totalGenerated : null
    const owed = owedDays(rec, rec.nextRunDate, today, left)
    const company = rec.companyId ? (await tx.company.findFirst({ where: { id: rec.companyId, organizationId: orgId }, select: { name: true } }))?.name ?? null : null

    const invoices: Array<{ id: string; invoiceNumber: string; day: Date }> = []
    const terms = invoiceTerms(rec.paymentTerms)
    for (const day of owed.due) {
      const items = rec.items.map((item) => ({
        productId: item.productId || undefined,
        name: item.name,
        description: item.description,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discount: item.discount,
        total: calculateItemTotal({ quantity: item.quantity, unitPrice: item.unitPrice, discount: item.discount }),
        sortOrder: item.sortOrder,
        customFields: item.customFields || undefined,
      }))
      const totals = calculateInvoiceTotals(items.map((i) => ({ quantity: i.quantity, unitPrice: i.unitPrice, discount: i.discount })), "percentage", 0, rec.taxRate, rec.includeVat)
      const number = rec.totalGenerated + invoices.length + 1
      const invoice = await tx.invoice.create({
        data: {
          reminderPlan: await planForNewInvoice(orgId),
          organizationId: orgId,
          invoiceNumber: await generateInvoiceNumber(orgId, tx),
          title: invoiceTitle(rec.titleTemplate, rec.title, day, number, language),
          recurringInvoiceId: rec.id,
          recurringRunAt: day,
          companyId: rec.companyId || undefined,
          contactId: rec.contactId || undefined,
          dealId: rec.dealId || undefined,
          contractId: rec.contractId || undefined,
          currency: rec.currency,
          includeVat: rec.includeVat,
          taxRate: rec.taxRate,
          voen: rec.voen,
          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          taxAmount: totals.taxAmount,
          totalAmount: totals.totalAmount,
          paidAmount: 0,
          balanceDue: totals.totalAmount,
          issueDate: day,
          dueDate: calculateDueDate(day, terms.paymentTerms, terms.paymentTermsDays),
          paymentTerms: terms.paymentTerms,
          paymentTermsDays: terms.paymentTermsDays,
          recipientEmail: rec.recipientEmail,
          notes: rec.notes,
          termsAndConditions: rec.termsAndConditions,
          viewToken: crypto.randomUUID(),
          createdBy: rec.createdBy,
          items: { create: items },
        },
        select: { id: true, invoiceNumber: true },
      })
      invoices.push({ ...invoice, day })
    }

    const total = rec.totalGenerated + invoices.length
    const finished = (rec.maxOccurrences !== null && total >= rec.maxOccurrences) || owed.next === null
    await tx.recurringInvoice.update({
      where: { id: rec.id },
      data: {
        nextRunDate: finished ? null : owed.next,
        ...(invoices.length > 0 && { lastRunDate: now, totalGenerated: total }),
        ...(finished && { isActive: false }),
      },
    })
    return { rec, invoices, company }
  })
  if (!made || made.invoices.length === 0) return []

  const { rec, invoices, company } = made
  const newest = invoices.at(-1)!
  const sendsItself = rec.autoSend && !!rec.recipientEmail && newest.day.getTime() >= today.getTime() - SEND_WITHIN_DAYS * DAY
  let problem: RecurringSendProblem | undefined
  let sent = false
  if (rec.autoSend && !rec.recipientEmail) problem = "no_email"
  else if (sendsItself) {
    try {
      const outcome = await sendInvoiceToClient(orgId, newest.id, { recipientEmail: rec.recipientEmail! })
      if (outcome.sent) sent = true
      else problem = outcome.code === "HELD" ? "held" : outcome.code === "MAIL_NOT_CONNECTED" ? "smtp" : "failed"
    } catch (error) {
      console.error(`[recurring-invoices] ${orgId}/${rec.id}: sending ${newest.invoiceNumber} failed`, error)
      problem = "failed"
    }
  }
  await tellPeople(orgId, rec, invoices, sent, problem)
  return invoices.map((invoice) => ({
    recurringId: rec.id,
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    company,
    status: invoice === newest && sent ? "sent" : invoice === newest && problem && problem !== "no_email" ? "send_failed" : "generated",
    ...(invoice === newest && problem ? { problem } : {}),
  }))
}

/** The bell: the schedule's author, if they still work here and read invoices; else admins and managers. */
async function tellPeople(orgId: string, rec: Template, invoices: Array<{ id: string; invoiceNumber: string }>, sent: boolean, problem: RecurringSendProblem | undefined) {
  try {
    const author = rec.createdBy
      ? await prisma.user.findFirst({ where: { id: rec.createdBy, organizationId: orgId, isActive: true }, select: { id: true, role: true } })
      : null
    const people = author && checkPermission(author.role, "invoices", "read")
      ? [author]
      : await prisma.user.findMany({ where: { organizationId: orgId, isActive: true, role: { in: ["admin", "manager"] } }, select: { id: true, role: true } })
    if (people.length === 0) return
    const languageOf = await readersLanguages(orgId, people.map((person) => person.id))
    const newest = invoices.at(-1)!
    const text = recurringInvoiceNotice({ template: rec.title, numbers: invoices.map((invoice) => invoice.invoiceNumber), sent, problem })
    await Promise.allSettled(people.map((person) => createNotification({
      organizationId: orgId,
      userId: person.id,
      type: problem ? "warning" : "info",
      ...text(languageOf(person.id)),
      entityType: "invoice",
      entityId: newest.id,
      kind: "invoice.recurring_issued",
      idempotencyKey: `recurring-invoice:${newest.id}:${person.id}`,
    })))
  } catch (error) {
    console.error(`[recurring-invoices] ${orgId}/${rec.id}: the notice was not written`, error)
  }
}
