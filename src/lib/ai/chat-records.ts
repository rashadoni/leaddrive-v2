import { prisma } from "@/lib/prisma"
import type { Role } from "@/lib/permissions"
import { applyRecordFilter } from "@/lib/sharing-rules"
import { orgStageVocabulary } from "@/lib/deal-stage-vocabulary"
import { dateInputValueInTimezone } from "@/lib/timezone"
import { overdueInvoiceWhere, openLeadWhere, openTicketWhere, TASK_DONE_STATUSES } from "@/lib/crm-metrics"
import { organizationToday } from "@/lib/finance/today"
import { quoteBuyerName } from "@/lib/cpq/quote-customer"
import { canAccessVoiceRecord, type VoiceOrgModuleContext, type VoiceRecordType } from "@/lib/ai/voice/read-access"
import { canUseVoiceDataFields } from "@/lib/ai/voice/field-access"
import { buildVoiceTaskWhere } from "@/lib/ai/voice/task-scope"
import { recordRoute } from "@/lib/ai/voice/record-types"
import type { RecordLinks } from "@/lib/ai/record-links"
import type { ReplyLocale } from "@/lib/ai/reply-language"

/**
 * The records behind a summary, by name (owner, 2026-12-14: «информация какая-то скудная»).
 *
 * Da Vinci's chat answers from the voice assistant's summaries, and those are made to be heard: «12 deals, 40 000».
 * In writing that is nothing to act on. Beside the totals the chat now gets the few records that matter — the largest
 * deals and the ones that stand still, the invoices nobody paid, the leads nobody called — each with a link mark
 * (src/lib/ai/record-links.ts). The voice assistant still hears the totals alone.
 *
 * What a person may not see is not here: the same module and role gate as finding such a record, the sharing rules of
 * its list, and no family at all when their role has a hidden field on it. A family that cannot be read is absent,
 * never an empty list.
 */
export const RECORD_FAMILIES = ["deal", "invoice", "task", "lead", "ticket", "quote"] as const
export type RecordFamily = (typeof RECORD_FAMILIES)[number]

const TOOL_FAMILIES: Record<string, readonly RecordFamily[]> = {
  get_pipeline_by_stage: ["deal"],
  get_sales_by_manager: ["deal"],
  get_forecast_summary: ["deal"],
  get_overdue: ["invoice", "deal", "task"],
  get_daily_briefing: ["deal", "invoice", "task", "ticket", "lead"],
  get_leads_summary: ["lead"],
  get_lead_coverage: ["lead"],
  get_quotes_summary: ["quote"],
  get_boards_summary: ["task"],
}
const SECTION_FAMILIES: Record<string, readonly RecordFamily[]> = {
  deals: ["deal"], invoices: ["invoice"], tasks: ["task"], leads: ["lead"], tickets: ["ticket"], quotes: ["quote"],
}

export function recordFamilies(tool: string, input: unknown): readonly RecordFamily[] {
  if (tool !== "describe_section") return TOOL_FAMILIES[tool] ?? []
  return SECTION_FAMILIES[String((input as { section?: unknown } | null)?.section ?? "")] ?? []
}

export interface RecordReader {
  orgId: string
  userId: string
  role: Role
  org: VoiceOrgModuleContext
  timezone: string
  now: Date
  links: RecordLinks
}

type Row = Record<string, string | number | null | string[]>
/** Open records looked through to find the few named: more than any list here will ever show. */
const SCANNED = 2000
const DAY = 86_400_000

const daysSince = (now: Date, at: Date | null | undefined) => (at ? Math.max(0, Math.floor((now.getTime() - at.getTime()) / DAY)) : null)
const money = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100

async function ownersOf(orgId: string, ids: Array<string | null>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]
  if (wanted.length === 0) return new Map()
  const people: Array<{ id: string; name: string | null }> = await prisma.user.findMany({ where: { organizationId: orgId, id: { in: wanted } }, select: { id: true, name: true } })
  return new Map(people.flatMap((person) => (person.name ? [[person.id, person.name] as const] : [])))
}

function page(reader: RecordReader, type: VoiceRecordType, id: string): string | null {
  const route = recordRoute(type, id)
  return route ? reader.links.mark(route) : null
}

async function deals(reader: RecordReader, take: number): Promise<Row[]> {
  const { orgId, userId, role, now } = reader
  const { closedStages } = await orgStageVocabulary(orgId)
  const where = await applyRecordFilter(orgId, userId, role, "deal", { organizationId: orgId, ...(closedStages.length ? { stage: { notIn: closedStages } } : {}) })
  const open: Array<{ id: string; valueAmount: unknown; stageChangedAt: Date | null; createdAt: Date; expectedClose: Date | null }> = await prisma.deal.findMany({
    where, take: SCANNED, orderBy: { createdAt: "desc" }, select: { id: true, valueAmount: true, stageChangedAt: true, createdAt: true, expectedClose: true },
  })
  const standing = (deal: (typeof open)[number]) => (deal.stageChangedAt ?? deal.createdAt).getTime()
  const why = new Map<string, string[]>()
  const name = (reason: string, rows: typeof open) => { for (const deal of rows.slice(0, take)) why.set(deal.id, [...(why.get(deal.id) ?? []), reason]) }
  name("largest", open.filter((deal) => Number(deal.valueAmount) > 0).sort((a, b) => Number(b.valueAmount) - Number(a.valueAmount)))
  name("longest on its stage", open.filter((deal) => (daysSince(now, deal.stageChangedAt ?? deal.createdAt) ?? 0) >= 14).sort((a, b) => standing(a) - standing(b)))
  name("expected closing date has passed", open.filter((deal) => deal.expectedClose && deal.expectedClose < now).sort((a, b) => a.expectedClose!.getTime() - b.expectedClose!.getTime()))
  if (why.size === 0) return []
  const [rows, stages] = await Promise.all([
    prisma.deal.findMany({
      where: { organizationId: orgId, id: { in: [...why.keys()] } },
      select: { id: true, name: true, stage: true, valueAmount: true, currency: true, stageChangedAt: true, createdAt: true, expectedClose: true, assignedTo: true, contactId: true, company: { select: { name: true } } },
    }),
    prisma.pipelineStage.findMany({ where: { organizationId: orgId }, select: { name: true, displayName: true } }) as Promise<Array<{ name: string; displayName: string | null }>>,
  ])
  const label = new Map(stages.map((stage) => [stage.name, stage.displayName]))
  // A deal knows its contact by id alone.
  const [owners, contacts] = await Promise.all([
    ownersOf(orgId, rows.map((deal: { assignedTo: string | null }) => deal.assignedTo)),
    prisma.contact.findMany({ where: { organizationId: orgId, id: { in: rows.flatMap((deal: { contactId: string | null }) => deal.contactId ?? []) } }, select: { id: true, fullName: true } }) as Promise<Array<{ id: string; fullName: string }>>,
  ])
  const order = [...why.keys()]
  return [...rows].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).map((deal) => ({
    name: deal.name, client: deal.company?.name ?? contacts.find((one) => one.id === deal.contactId)?.fullName ?? null,
    amount: money(deal.valueAmount), currency: deal.currency, stage: label.get(deal.stage) || deal.stage,
    owner: owners.get(deal.assignedTo ?? "") ?? null,
    daysOnStage: daysSince(now, deal.stageChangedAt ?? deal.createdAt),
    daysPastExpectedClose: deal.expectedClose && deal.expectedClose < now ? daysSince(now, deal.expectedClose) : null,
    namedBecause: why.get(deal.id) ?? [], link: page(reader, "deal", deal.id),
  }))
}

async function invoices(reader: RecordReader, take: number): Promise<Row[]> {
  const { orgId, now } = reader
  // The same invoices the overdue total and «Finance» count (lib/crm-metrics).
  const organization = await prisma.organization.findFirst({ where: { id: orgId }, select: { settings: true } }) as { settings: unknown } | null
  const rows = await prisma.invoice.findMany({
    where: { organizationId: orgId, ...overdueInvoiceWhere(organizationToday(organization?.settings, now).today) }, orderBy: { balanceDue: "desc" }, take,
    select: { id: true, invoiceNumber: true, balanceDue: true, currency: true, dueDate: true, recipientName: true, company: { select: { name: true } }, contact: { select: { fullName: true } } },
  })
  return rows.map((invoice: (typeof rows)[number]) => ({
    number: invoice.invoiceNumber, client: invoice.company?.name ?? invoice.contact?.fullName ?? invoice.recipientName ?? null,
    unpaid: money(invoice.balanceDue), currency: invoice.currency, daysOverdue: daysSince(now, invoice.dueDate), link: page(reader, "invoice", invoice.id),
  }))
}

async function tasks(reader: RecordReader, take: number): Promise<Row[]> {
  const { orgId, userId, role, now } = reader
  const scope = await buildVoiceTaskWhere(orgId, { userId, role })
  const rows = await prisma.task.findMany({
    where: { AND: [scope, { status: { notIn: [...TASK_DONE_STATUSES] }, dueDate: { lt: now } }] }, orderBy: { dueDate: "asc" }, take,
    select: { id: true, title: true, dueDate: true, priority: true, assignedTo: true },
  })
  const owners = await ownersOf(orgId, rows.map((task: { assignedTo: string | null }) => task.assignedTo))
  return rows.map((task: (typeof rows)[number]) => ({
    title: task.title, assignee: owners.get(task.assignedTo ?? "") ?? null, priority: task.priority, daysOverdue: daysSince(now, task.dueDate), link: page(reader, "task", task.id),
  }))
}

async function leads(reader: RecordReader, take: number): Promise<Row[]> {
  const { orgId, userId, role, now } = reader
  const where = await applyRecordFilter(orgId, userId, role, "lead", { organizationId: orgId, ...openLeadWhere() })
  const rows = await prisma.lead.findMany({
    where, orderBy: { createdAt: "asc" }, take, select: { id: true, contactName: true, companyName: true, source: true, status: true, score: true, assignedTo: true, createdAt: true },
  })
  const owners = await ownersOf(orgId, rows.map((lead: { assignedTo: string | null }) => lead.assignedTo))
  return rows.map((lead: (typeof rows)[number]) => ({
    name: lead.contactName, company: lead.companyName, source: lead.source, status: lead.status, score: lead.score,
    owner: owners.get(lead.assignedTo ?? "") ?? null, daysSinceItCame: daysSince(now, lead.createdAt), link: page(reader, "lead", lead.id),
  }))
}

async function tickets(reader: RecordReader, take: number): Promise<Row[]> {
  const { orgId, userId, role, now } = reader
  const where = await applyRecordFilter(orgId, userId, role, "ticket", { organizationId: orgId, ...openTicketWhere() })
  const rows = await prisma.ticket.findMany({
    where, orderBy: { createdAt: "asc" }, take,
    select: { id: true, ticketNumber: true, subject: true, status: true, priority: true, assignedTo: true, createdAt: true, slaDueAt: true, company: { select: { name: true } }, contact: { select: { fullName: true } } },
  })
  const owners = await ownersOf(orgId, rows.map((ticket: { assignedTo: string | null }) => ticket.assignedTo))
  return rows.map((ticket: (typeof rows)[number]) => ({
    number: ticket.ticketNumber, subject: ticket.subject, client: ticket.company?.name ?? ticket.contact?.fullName ?? null, status: ticket.status, priority: ticket.priority,
    owner: owners.get(ticket.assignedTo ?? "") ?? null, daysOpen: daysSince(now, ticket.createdAt), answerDeadlinePassed: ticket.slaDueAt ? String(ticket.slaDueAt < now) : null, link: page(reader, "ticket", ticket.id),
  }))
}

async function quotes(reader: RecordReader, take: number): Promise<Row[]> {
  const { orgId, now, timezone } = reader
  const rows = await prisma.quote.findMany({
    where: { organizationId: orgId, status: { in: ["sent", "viewed"] } }, orderBy: { totalAmount: "desc" }, take,
    select: { id: true, quoteNumber: true, status: true, totalAmount: true, currency: true, validUntil: true, customerName: true, company: { select: { name: true } }, contact: { select: { fullName: true } }, deal: { select: { company: { select: { name: true } } } } },
  })
  return rows.map((quote: (typeof rows)[number]) => ({
    number: quote.quoteNumber, client: quoteBuyerName(quote), amount: money(quote.totalAmount), currency: quote.currency, status: quote.status,
    validUntil: quote.validUntil ? dateInputValueInTimezone(quote.validUntil, timezone) : null, expired: String(Boolean(quote.validUntil && quote.validUntil < now)), link: page(reader, "quote", quote.id),
  }))
}

const READ: Record<RecordFamily, { key: string; is: string; rows: (reader: RecordReader, take: number) => Promise<Row[]> }> = {
  deal: { key: "deals", is: "open deals: the largest, the longest on one stage, the ones past their closing date", rows: deals },
  invoice: { key: "overdueInvoices", is: "the largest unpaid invoices past their date", rows: invoices },
  task: { key: "overdueTasks", is: "the most overdue tasks", rows: tasks },
  lead: { key: "waitingLeads", is: "open leads waiting the longest", rows: leads },
  ticket: { key: "openTickets", is: "open tickets waiting the longest", rows: tickets },
  quote: { key: "quotesWaitingForAnswer", is: "the largest quotes the client has not answered", rows: quotes },
}

async function mayRead(reader: RecordReader, family: RecordFamily): Promise<boolean> {
  return canAccessVoiceRecord(reader.role, reader.org, family) && await canUseVoiceDataFields(reader.orgId, reader.role, [family])
}

/** The named records for these families, or null when there is nothing the reader may see by name. */
export async function namedRecords(reader: RecordReader, families: readonly RecordFamily[]): Promise<Record<string, unknown> | null> {
  // A briefing touches everything: fewer of each.
  const take = families.length > 3 ? 3 : 5
  const read = await Promise.all(families.map(async (family) => {
    const { key, is, rows } = READ[family]
    try {
      if (!await mayRead(reader, family)) return null
      const found = await rows(reader, take)
      return found.length > 0 ? [key, { whatTheseAre: `${is}; not the whole list`, rows: found }] as const : null
    } catch (error) {
      // The totals stand without the names.
      console.error(`[davinci] records by name failed: ${family}`, error instanceof Error ? error.name : "unknown error")
      return null
    }
  }))
  const named = read.filter((entry) => entry !== null)
  return named.length > 0 ? Object.fromEntries(named) : null
}

/**
 * The records a verified period report counted, written by the server under its sentence: that answer is the report's
 * own rendering, so the model has no hand in this list either. The same deals the total counts — the latest recorded
 * win of each (buildSalesPeriodSummary) — and nothing for a metric that has no such list here.
 */
const PERIOD_FAMILY: Record<string, RecordFamily> = {
  sales_won: "deal", deals_created: "deal", leads_created: "lead", quotes_created: "quote", quotes_sent: "quote", quotes_accepted: "quote",
  tasks_completed: "task", tickets_resolved: "ticket",
}
const PERIOD_ROWS = 8

export function analyticsFamily(evidence: Record<string, unknown>): RecordFamily | null {
  return evidence.kind === "crm_period_report" || evidence.kind === "crm_ranking" ? PERIOD_FAMILY[String(evidence.metric)] ?? null : null
}

export async function periodRecordLines(reader: RecordReader, evidence: Record<string, unknown>, locale: ReplyLocale): Promise<string> {
  const metric = String(evidence.metric)
  const family = PERIOD_FAMILY[metric]
  const period = evidence.period as { fromInclusive?: string; toExclusive?: string } | undefined
  if (evidence.kind !== "crm_period_report" || !period?.fromInclusive || !period.toExclusive || !(family === "deal" || family === "lead")) return ""
  if (!await mayRead(reader, family)) return ""
  const { orgId } = reader
  const within = { gte: new Date(period.fromInclusive), lt: new Date(period.toExclusive) }
  const sum = (amount: unknown, currency: string | null) => `${new Intl.NumberFormat(locale === "en" ? "en-US" : "ru-RU", { maximumFractionDigits: 2 }).format(money(amount)).replace(/[\u00a0\u202f]/g, " ")} ${currency ?? ""}`.trim()
  const line = (name: string, href: string | null, rest: Array<string | null | undefined>) => {
    const said = name.replace(/[\[\]\n*`|]/g, " ").trim()
    return `- ${[href ? `[${said}](${href})` : said, ...rest.filter(Boolean)].join(" — ")}`
  }
  if (family === "lead") {
    const rows = await prisma.lead.findMany({ where: { organizationId: orgId, createdAt: within }, orderBy: { createdAt: "desc" }, take: PERIOD_ROWS, select: { id: true, contactName: true, companyName: true, source: true } })
    return rows.map((lead: (typeof rows)[number]) => line(lead.contactName, recordRoute("lead", lead.id), [lead.companyName, lead.source])).join("\n")
  }
  if (metric === "deals_created") {
    const rows = await prisma.deal.findMany({ where: { organizationId: orgId, createdAt: within }, orderBy: { valueAmount: "desc" }, take: PERIOD_ROWS, select: { id: true, name: true, valueAmount: true, currency: true, company: { select: { name: true } } } })
    return rows.map((deal: (typeof rows)[number]) => line(deal.name, recordRoute("deal", deal.id), [deal.company?.name, sum(deal.valueAmount, deal.currency)])).join("\n")
  }
  const moves: Array<{ dealId: string; toAmount: unknown; currency: string | null }> = await prisma.pipelineStageTransition.findMany({
    where: { organizationId: orgId, transitionType: "won", transitionedAt: within }, orderBy: [{ transitionedAt: "desc" }, { id: "desc" }], select: { dealId: true, toAmount: true, currency: true },
  })
  const won = new Map<string, (typeof moves)[number]>()
  for (const move of moves) if (!won.has(move.dealId)) won.set(move.dealId, move)
  const top = [...won.values()].sort((a, b) => Number(b.toAmount ?? 0) - Number(a.toAmount ?? 0)).slice(0, PERIOD_ROWS)
  const deals: Array<{ id: string; name: string; company: { name: string } | null }> = top.length === 0 ? [] : await prisma.deal.findMany({ where: { organizationId: orgId, id: { in: top.map((move) => move.dealId) } }, select: { id: true, name: true, company: { select: { name: true } } } })
  return top.flatMap((move) => {
    const deal = deals.find((one) => one.id === move.dealId)
    return deal ? [line(deal.name, recordRoute("deal", deal.id), [deal.company?.name, sum(move.toAmount, move.currency)])] : []
  }).join("\n")
}

/** The button under an answer: the section where the rest of these records are. */
export interface SectionLink { href: string; label: string }
export type SectionKey = RecordFamily | "contact" | "company"
const SECTION: Record<SectionKey, { href: string } & Record<ReplyLocale, string>> = {
  deal: { href: "/deals", az: "Bütün sövdələşmələr", ru: "Все сделки", en: "All deals" },
  invoice: { href: "/invoices", az: "Bütün hesab-fakturalar", ru: "Все счета", en: "All invoices" },
  task: { href: "/tasks", az: "Bütün tapşırıqlar", ru: "Все задачи", en: "All tasks" },
  lead: { href: "/leads", az: "Bütün lidlər", ru: "Все лиды", en: "All leads" },
  ticket: { href: "/tickets", az: "Bütün müraciətlər", ru: "Все обращения", en: "All tickets" },
  quote: { href: "/quotes", az: "Bütün kommersiya təklifləri", ru: "Все предложения", en: "All quotes" },
  contact: { href: "/contacts", az: "Bütün kontaktlar", ru: "Все контакты", en: "All contacts" },
  company: { href: "/companies", az: "Bütün şirkətlər", ru: "Все компании", en: "All companies" },
}
/** The sections of the records the answer names; of everything that was read when it names none. */
export async function sectionLinks(reader: RecordReader, families: readonly SectionKey[], locale: ReplyLocale, reply = ""): Promise<SectionLink[]> {
  const named = [...reply.matchAll(/\]\((\/[a-z]+)\//g)].flatMap(([, href]) => (Object.keys(SECTION) as SectionKey[]).filter((key) => SECTION[key].href === href))
  const links: SectionLink[] = []
  for (const family of new Set(named.length > 0 ? named : families)) {
    if (links.length === 3) break
    if (canAccessVoiceRecord(reader.role, reader.org, family)) links.push({ href: SECTION[family].href, label: SECTION[family][locale] })
  }
  return links
}
