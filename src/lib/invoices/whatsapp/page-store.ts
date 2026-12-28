/**
 * What «WhatsApp xatırlatmaları» shows (/invoices/whatsapp, docs/mockups/whatsapp-reminders): how the sending stands, what
 * came of it in thirty days, who answered, what goes today and next, and what had to go by letter. Every row is decided by
 * the functions the job itself asks (src/lib/invoices/remind.ts), so the page promises nothing the job will not do.
 * Runs in the tenant scope of the route.
 */
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { OPEN_INVOICE_STATUSES } from "@/lib/finance/open-items"
import { maskSignerPhone, signerPhone } from "@/lib/esign/signer-contact"
import { lateBy } from "@/lib/invoices/board"
import { holdsReminders } from "@/lib/invoices/answers"
import { readStandings } from "@/lib/invoices/answers-store"
import { loadLateToRemind } from "@/lib/invoices/board-store"
import { heldByAnswer, nextPlanDay, readReminderPlan } from "@/lib/invoices/reminder-plan"
import { reminderLocale, type ReminderFacts, type ReminderLocale } from "@/lib/invoices/reminder-words"
import { templatePriceUsd } from "@/lib/whatsapp-price"
import {
  factsOf, letterReason, loadReminderSender, readyLocales, refreshTexts, storedTexts, wayOf, whatsappState, type LetterReason, type TextRow, type TextState, type WhatsappState, type WrittenInvoice,
} from "@/lib/invoices/whatsapp/sender"
import { REMINDER_LOCALES, TEXT_KINDS } from "@/lib/invoices/whatsapp/texts"

export interface PageRow {
  id: string; number: string; customer: string | null; person: string | null; phone: string | null; balance: number; currency: string; late: number | null
  /** The day of the plan and its date, for what is still to go. */
  day?: number; on?: string; way?: "whatsapp" | "email"
  why?: LetterReason | "refused" | null
  reply?: { at: string; text: string | null; conversationId: string | null }
}
export interface WhatsappPage {
  state: WhatsappState
  numbers: { id: string; name: string; phone: string | null }[]
  channelConfigId: string | null
  days: number[]
  company: string
  languages: { locale: ReminderLocale; state: TextState }[]
  /** Two real invoices of the company in the message, or made-up ones while it has none. */
  samples: { before: ReminderFacts; late: ReminderFacts }
  sampleLocale: ReminderLocale
  /** What Meta takes for one message, in dollars, by the category it gave. */
  priceUsd: number
  testPhone: string | null
  month: { sent: number; arrived: number; read: number; paid: number; costUsd: number }
  toRemind: number
  answered: PageRow[]
  today: PageRow[]; todayCount: number
  next: PageRow[]; nextCount: number
  letters: PageRow[]
}

const SHOWN = 30
const MONTH = 30 * 86_400_000
const PAID_WITHIN = 3 * 86_400_000

const SELECT = {
  id: true, invoiceNumber: true, balanceDue: true, currency: true, dueDate: true, documentLanguage: true, recipientName: true, recipientEmail: true, reminderPlan: true,
  company: { select: { id: true, name: true, phone: true, email: true } }, contact: { select: { id: true, fullName: true, phone: true, email: true } },
} as const
type Stored = WrittenInvoice & { recipientName: string | null; reminderPlan: unknown }

function rowOf(invoice: Stored, today: Date): PageRow {
  const { company, contact } = invoice
  return {
    id: invoice.id, number: invoice.invoiceNumber, customer: company?.name ?? contact?.fullName ?? (invoice.recipientName?.trim() || null), person: company ? contact?.fullName ?? null : null,
    phone: contact?.phone || company?.phone || null, balance: decimalToNumber(invoice.balanceDue as never), currency: invoice.currency, late: lateBy(invoice.dueDate, today),
  }
}

export interface PageReader { userId: string; /** Whether the reader may see what the customer wrote on this number. */ seesChat: (channelConfigId: string | null) => boolean }

export async function loadWhatsappPage(orgId: string, reader: PageReader, now = new Date(), opts: { refresh?: boolean } = {}): Promise<WhatsappPage> {
  const [sender, rawNumbers, user] = await Promise.all([
    loadReminderSender(orgId, now),
    prisma.channelConfig.findMany({ where: { organizationId: orgId, channelType: "whatsapp", isActive: true }, orderBy: { createdAt: "asc" }, select: { id: true, configName: true, displayName: true, settings: true } }) as Promise<{ id: string; configName: string | null; displayName: string | null; settings: unknown }[]>,
    prisma.user.findFirst({ where: { id: reader.userId, organizationId: orgId }, select: { phone: true, verifiedPhone: true } }) as Promise<{ phone: string | null; verifiedPhone: string | null } | null>,
  ])
  const org: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const plan = readReminderPlan(((org?.settings ?? {}) as { invoice?: { reminderPlan?: unknown } }).invoice?.reminderPlan)
  const numbers = rawNumbers.map((row) => {
    const phone = (row.settings as { displayPhoneNumber?: unknown } | null)?.displayPhoneNumber
    return { id: row.id, name: row.displayName || row.configName || "WhatsApp", phone: typeof phone === "string" && phone ? phone : null }
  })
  let texts: TextRow[] = sender.config ? await storedTexts(orgId, sender.config.id) : []
  // Opening the page asks Meta again while something is not approved: the person came to see exactly that.
  if (opts.refresh !== false && sender.setting.on && sender.config && texts.some((row) => row.state !== "approved")) texts = await refreshTexts(orgId, sender.config)
  const state = whatsappState(sender.setting, sender.config, texts)
  const ownPhone = signerPhone(user?.verifiedPhone, sender.country) ?? signerPhone(user?.phone, sender.country)

  const since = new Date(now.getTime() - MONTH)
  const day = sender.today.toISOString().slice(0, 10)
  const [open, went, toRemind] = await Promise.all([
    prisma.invoice.findMany({
      where: { organizationId: orgId, status: { in: OPEN_INVOICE_STATUSES }, balanceDue: { gt: 0 } }, orderBy: { dueDate: "asc" }, take: 5000,
      select: { ...SELECT, reminders: { where: { OR: [{ planDay: { not: null } }, { repliedAt: { not: null } }, { waProblem: { not: null } }] }, orderBy: { createdAt: "desc" }, select: { planDay: true, dueOn: true, createdAt: true, repliedAt: true, conversationId: true, channel: true, status: true, waProblem: true } } },
    }) as Promise<(Stored & { reminders: { planDay: number | null; dueOn: Date | null; createdAt: Date; repliedAt: Date | null; conversationId: string | null; channel: string; status: string; waProblem: string | null }[] })[]>,
    prisma.invoiceReminder.findMany({ where: { organizationId: orgId, waMessageId: { not: null }, createdAt: { gte: since } }, select: { invoiceId: true, status: true, channel: true, category: true, createdAt: true } }) as Promise<{ invoiceId: string; status: string; channel: string; category: string | null; createdAt: Date }[]>,
    loadLateToRemind(orgId, now),
  ])

  const stands = await readStandings(orgId, open.map((invoice) => invoice.id), day)
  const today: PageRow[] = [], next: PageRow[] = [], letters: PageRow[] = [], waiting: { row: PageRow; at: Date; conversationId: string | null; planned: boolean }[] = []
  for (const invoice of open) {
    const own = readReminderPlan(invoice.reminderPlan)
    const reply = invoice.reminders.filter((row) => heldByAnswer(own, row.repliedAt)).sort((a, b) => b.repliedAt!.getTime() - a.repliedAt!.getTime())[0]
    if (reply) { waiting.push({ row: rowOf(invoice, sender.today), at: reply.repliedAt!, conversationId: reply.conversationId, planned: own.on }); continue }
    const missed = invoice.reminders[0]
    if (missed?.waProblem && missed.createdAt.getTime() >= now.getTime() - 14 * 86_400_000) letters.push({ ...rowOf(invoice, sender.today), why: letterReason(missed.waProblem), way: missed.channel === "email" && missed.status !== "failed" ? "email" : undefined })
    // Who said on the page of the invoice that they have paid, named a day or asked is not written to by itself.
    if (!own.on || !invoice.dueDate || holdsReminders(stands.get(invoice.id) ?? null)) continue
    const dueOn = invoice.dueDate.toISOString().slice(0, 10)
    const step = nextPlanDay(own, dueOn, day, invoice.reminders.filter((row) => row.planDay !== null && row.dueOn?.toISOString().slice(0, 10) === dueOn).map((row) => row.planDay!))
    if (!step) continue
    const way = wayOf(sender, invoice)
    const row: PageRow = { ...rowOf(invoice, sender.today), day: step.day, on: step.on, way: way.way, why: way.way === "email" ? way.why : null };
    (step.on === day ? today : next).push(row)
  }
  next.sort((a, b) => a.on!.localeCompare(b.on!))

  return {
    state, numbers, channelConfigId: numbers.some((row) => row.id === sender.setting.channelConfigId) ? sender.setting.channelConfigId : null,
    days: plan.days, company: sender.company,
    languages: REMINDER_LOCALES.map((locale) => ({ locale, state: readyLocales(texts).includes(locale) ? "approved" as const : TEXT_KINDS.some((kind) => texts.find((row) => row.locale === locale && row.kind === kind)?.state === "refused") ? "refused" as const : "pending" as const })),
    ...samplesOf(open, sender.today),
    priceUsd: templatePriceUsd(texts.find((row) => row.state === "approved" && row.category !== "UTILITY")?.category ?? "UTILITY"),
    testPhone: ownPhone ? maskSignerPhone(ownPhone) : null,
    month: await monthOf(orgId, went),
    toRemind: toRemind.length,
    answered: await repliesOf(orgId, waiting, reader),
    today: today.slice(0, SHOWN), todayCount: today.length, next: next.slice(0, SHOWN), nextCount: next.length, letters: letters.slice(0, SHOWN),
  }
}

/** The person sees the company's own invoices in the message, not an example, as soon as there are any. */
function samplesOf(open: readonly WrittenInvoice[], today: Date): Pick<WhatsappPage, "samples" | "sampleLocale"> {
  const facts = open.map((invoice) => ({ invoice, facts: factsOf(invoice, today) })).filter((one) => one.facts.dueDate)
  const late = facts.filter((one) => one.facts.late).at(-1), before = facts.find((one) => !one.facts.late)
  const shifted = (days: number) => new Date(today.getTime() + days * 86_400_000).toISOString().slice(0, 10)
  return {
    samples: {
      before: before?.facts ?? { number: "INV-2026-00137", balance: 9440, currency: late?.facts.currency ?? "AZN", dueDate: shifted(3), late: false },
      late: late?.facts ?? { number: "INV-2026-00131", balance: 2360, currency: before?.facts.currency ?? "AZN", dueDate: shifted(-12), late: true },
    },
    sampleLocale: reminderLocale((before ?? late)?.invoice.documentLanguage),
  }
}

/** Thirty days in four figures. «Paid» — invoices with a payment on the day of a reminder or in the three days after it: what came after, not because. */
async function monthOf(orgId: string, went: readonly { invoiceId: string; status: string; channel: string; category: string | null; createdAt: Date }[]): Promise<WhatsappPage["month"]> {
  const own = went.filter((row) => row.channel === "whatsapp")
  const arrived = own.filter((row) => row.status === "delivered" || row.status === "read")
  const ids = [...new Set(own.map((row) => row.invoiceId))]
  const payments: { invoiceId: string; paymentDate: Date }[] = ids.length === 0 ? [] : await prisma.invoicePayment.findMany({ where: { organizationId: orgId, invoiceId: { in: ids } }, select: { invoiceId: true, paymentDate: true } })
  const paid = new Set(payments.filter((payment) => own.some((row) => {
    if (row.invoiceId !== payment.invoiceId) return false
    const after = payment.paymentDate.getTime() - Date.parse(`${row.createdAt.toISOString().slice(0, 10)}T00:00:00.000Z`)
    return after >= 0 && after <= PAID_WITHIN
  })).map((payment) => payment.invoiceId))
  return {
    sent: own.length, arrived: arrived.length, read: own.filter((row) => row.status === "read").length, paid: paid.size,
    // Meta bills what it delivered.
    costUsd: Math.round(arrived.reduce((sum, row) => sum + templatePriceUsd(row.category ?? "UTILITY"), 0) * 100) / 100,
  }
}

async function repliesOf(orgId: string, waiting: { row: PageRow; at: Date; conversationId: string | null; planned: boolean }[], reader: PageReader): Promise<PageRow[]> {
  const ids = [...new Set(waiting.map((one) => one.conversationId).filter((id): id is string => !!id))]
  if (ids.length === 0) return []
  const first = new Date(Math.min(...waiting.map((one) => one.at.getTime())) - 60_000)
  const [chats, messages]: [{ id: string; channelConfigId: string | null }[], { conversationId: string; direction: string; body: string | null; createdAt: Date; metadata: unknown }[]] = await Promise.all([
    prisma.socialConversation.findMany({ where: { id: { in: ids }, organizationId: orgId }, select: { id: true, channelConfigId: true } }),
    prisma.channelMessage.findMany({ where: { organizationId: orgId, conversationId: { in: ids }, createdAt: { gte: first } }, orderBy: { createdAt: "desc" }, take: 500, select: { conversationId: true, direction: true, body: true, createdAt: true, metadata: true } }),
  ])
  return waiting.sort((a, b) => b.at.getTime() - a.at.getTime()).flatMap((one): PageRow[] => {
    const own = messages.filter((message) => message.conversationId === one.conversationId && message.createdAt.getTime() >= one.at.getTime() - 60_000)
    // Nothing is planned for it and the customer has been answered: there is nothing left to decide.
    if (!one.planned && own.some((message) => message.direction === "outbound" && !(message.metadata as { invoiceReminder?: unknown } | null)?.invoiceReminder)) return []
    const chat = chats.find((row) => row.id === one.conversationId)
    const sees = !!chat && reader.seesChat(chat.channelConfigId)
    const said = own.find((message) => message.direction === "inbound")
    return [{ ...one.row, reply: { at: (said?.createdAt ?? one.at).toISOString(), text: sees ? said?.body?.slice(0, 240) ?? null : null, conversationId: sees ? one.conversationId : null } }]
  }).slice(0, SHOWN)
}
