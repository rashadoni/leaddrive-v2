/**
 * Smart AI Search — read-only tool executor.
 *
 * Validates the LLM-proposed filter with the tool's Zod `.strict()` schema
 * (closed whitelist → no hallucinated fields reach Prisma), runs an org-scoped
 * query inside the caller's RLS tenant context, and returns a typed
 * `ReadResultData` the UI renders as a table.
 *
 * Safety invariants:
 *  - every WHERE pins `organizationId` (defense-in-depth atop fail-closed RLS);
 *  - results are bounded by HARD_LIMIT;
 *  - no create/update/delete — read-only by construction;
 *  - audit logs the entity + row count only, never the free-text search value.
 */
import { prisma, logAudit } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { canRead, type Role } from "@/lib/permissions"
import { applyRecordFilter } from "@/lib/sharing-rules"
import { buildTaskListWhere, parseTaskListFilters } from "@/lib/tasks/list-query"
import { canUseVoiceDataFields } from "@/lib/ai/voice/field-access"
import { localDateTimeToUtc } from "@/lib/timezone"
import { quoteBuyerName } from "@/lib/cpq/quote-customer"
import { shownStage, stagesNamed } from "./stage-labels"
import type { ReplyLocale } from "./reply-language"
import { organizationToday } from "@/lib/finance/today"
import {
  dealStageRule, INVOICE_OWED_STATUSES, LEAD_CLOSED_STATUSES, openTaskWhere, openTicketWhere, overdueInvoiceWhere, overdueTaskWhere,
  TASK_DONE_STATUSES, TICKET_CLOSED_STATUSES,
} from "@/lib/crm-metrics"
import type { ToolResult } from "./tool-executor"
import {
  READ_TOOL_SCHEMAS,
  READ_COLUMNS,
  DEFAULT_LIMIT,
  HARD_LIMIT,
  READ_TOOL_PERMISSION,
  type ReadResultData,
  type ReadResultRow,
  type ReadEntityType,
} from "./read-tools"

export interface ReadCtx {
  orgId: string
  userId: string
  role: Role
  timezone: string
  /** When the question is asked; «overdue» is late against it. */
  now?: Date
  /** The question's language: stages are named in it, as the board names them. */
  locale?: ReplyLocale
}

/**
 * Narrow a list to what this person's own screen shows (owner 2026-11-26:
 * Da Vinci answers every employee "within their rights"). The rules are the
 * screens' own, not a copy:
 *  - deals and tickets: `applyRecordFilter` - own, assigned, the shared
 *    intake queue and sharing-rule grants (managers and above: everything);
 *  - tasks: `buildTaskListWhere`, the builder of the task list and its
 *    export - sharing rules plus board access and department isolation,
 *    which binds managers too;
 *  - contacts: `applyRecordFilter` as well (today tenant-wide, as on screen);
 *  - invoices: tenant-wide for every role that may read them, as on screen.
 * Null means the screen would show nothing.
 */
async function visibleWhere(
  entity: ReadEntityType,
  where: Record<string, any>,
  ctx: ReadCtx,
): Promise<Record<string, any> | null> {
  switch (entity) {
    case "deal":
    case "ticket":
    case "contact":
    case "lead":
    case "company":
      return await applyRecordFilter(ctx.orgId, ctx.userId, ctx.role, entity, where) as Record<string, any>
    case "task": {
      const access = await buildTaskListWhere(ctx.orgId, ctx.userId, ctx.role, parseTaskListFilters(new URLSearchParams()))
      if (access.blocked) return null
      // AND-ed beside the list's own filters, which stay where they were.
      return { ...where, AND: [...(Array.isArray(where.AND) ? where.AND : []), access.where] }
    }
    case "invoice":
    case "quote":
      return where
  }
}

const READ_TOOL_ENTITY: Record<string, ReadEntityType> = {
  list_invoices: "invoice",
  list_deals: "deal",
  list_tasks: "task",
  list_tickets: "ticket",
  list_contacts: "contact",
  list_leads: "lead",
  list_quotes: "quote",
  list_companies: "company",
}

/** Defense-in-depth cap — the Zod schema has no max, so this is the live limit. */
function clampLimit(limit?: number): number {
  if (!limit || limit < 1) return DEFAULT_LIMIT
  return Math.min(Math.floor(limit), HARD_LIMIT)
}

/** Resolve an assignee filter — "me" maps to the caller. */
function resolveAssignee(value: string | undefined, userId: string): string | undefined {
  if (!value) return undefined
  return value === "me" ? userId : value
}

function isoOrNull(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null
}

function nextDateKey(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) throw new Error("Invalid date filter")
  const shifted = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1))
  return `${shifted.getUTCFullYear().toString().padStart(4, "0")}-${(shifted.getUTCMonth() + 1).toString().padStart(2, "0")}-${shifted.getUTCDate().toString().padStart(2, "0")}`
}

function dateRange(
  from: string | undefined,
  to: string | undefined,
  timezone: string,
): { gte?: Date; lt?: Date } | undefined {
  if (!from && !to) return undefined
  const range: { gte?: Date; lt?: Date } = {}
  if (from) range.gte = localDateTimeToUtc(`${from}T00:00`, timezone)
  // dateTo is an inclusive user-local calendar date. Prisma receives the next
  // local midnight as an exclusive bound so the entire day is included.
  if (to) range.lt = localDateTimeToUtc(`${nextDateKey(to)}T00:00`, timezone)
  return range
}

function numberRange(min?: number, max?: number): { gte?: number; lte?: number } | undefined {
  if (min == null && max == null) return undefined
  const range: { gte?: number; lte?: number } = {}
  if (min != null) range.gte = min
  if (max != null) range.lte = max
  return range
}

/** The sum of every record the list matches, per currency: a total the model need not add up itself. */
async function sumsOf(model: "deal" | "invoice" | "quote", field: string, where: Record<string, any>): Promise<Array<{ currency: string; amount: number }>> {
  const rows = await (prisma as any)[model].groupBy({ by: ["currency"], where, _sum: { [field]: true } }) as Array<{ currency: string | null; _sum: Record<string, unknown> }>
  return rows
    .map((row) => ({ currency: (row.currency || "AZN").toUpperCase(), amount: Math.round(decimalToNumber(row._sum[field] as never) * 100) / 100 }))
    .filter((row) => row.amount !== 0)
    .sort((a, b) => b.amount - a.amount)
}

function buildResult(
  entityType: ReadEntityType,
  rows: ReadResultRow[],
  total: number,
  listHref: string,
  amounts?: Array<{ currency: string; amount: number }>,
): ReadResultData {
  return {
    ...(amounts ? { amounts } : {}),
    entityType,
    columns: READ_COLUMNS[entityType],
    rows,
    total,
    returned: rows.length,
    truncated: total > rows.length,
    listHref,
  }
}

/* ─── What a filter means, per entity — shared by the lists and count_records ─ */

/**
 * The filter as a WHERE, before visibility. «state» (open, closed, overdue…) is lib/crm-metrics' rule: the same open
 * pipeline, finished task and overdue invoice the screens count.
 */
export async function filterWhere(entity: ReadEntityType, input: any, ctx: ReadCtx): Promise<Record<string, any>> {
  const now = ctx.now ?? new Date()
  const where: Record<string, any> = { organizationId: ctx.orgId }
  const assignee = resolveAssignee(input.assignedTo, ctx.userId)
  const created = dateRange(input.dateFrom, input.dateTo, ctx.timezone)
  switch (entity) {
    case "invoice": {
      if (input.status) where.status = input.status
      if (input.companyId) where.companyId = input.companyId
      if (input.contactId) where.contactId = input.contactId
      if (created) where.issueDate = created
      const amount = numberRange(input.minAmount, input.maxAmount)
      if (amount) where.totalAmount = amount
      if (input.state === "owed") Object.assign(where, { status: { in: [...INVOICE_OWED_STATUSES] }, balanceDue: { gt: 0 } })
      if (input.state === "overdue") {
        const organization = await prisma.organization.findFirst({ where: { id: ctx.orgId }, select: { settings: true } }) as { settings: unknown } | null
        Object.assign(where, overdueInvoiceWhere(organizationToday(organization?.settings, now).today))
      }
      return where
    }
    case "deal": {
      // A stage is named as the board shows it («Təklif») or as it is stored («PROPOSAL»): both find it.
      if (input.stage) where.stage = { in: await stageSpellings(ctx.orgId, input.stage) }
      if (input.pipelineId) where.pipelineId = input.pipelineId
      if (input.companyId) where.companyId = input.companyId
      if (assignee) where.assignedTo = assignee
      const value = numberRange(input.minValue, input.maxValue)
      if (value) where.valueAmount = value
      if (created) where.createdAt = created
      const closing = dateRange(input.closeFrom, input.closeTo, ctx.timezone)
      if (closing) where.expectedClose = closing
      if (input.state) {
        const rule = await dealStageRule(ctx.orgId)
        const stages = { open: { notIn: [...rule.closed] }, won: { in: [...rule.won] }, lost: { in: [...rule.lost] }, overdue: { notIn: [...rule.closed] } }[input.state as "open" | "won" | "lost" | "overdue"]
        // A stage named in the filter and a state together: both must hold.
        if (stages) where.AND = [...(where.AND ?? []), { stage: stages }]
        if (input.state === "overdue") where.AND = [...where.AND, { expectedClose: { lt: now } }]
      }
      return where
    }
    case "task": {
      // Task is the only one with soft-delete. The prisma extension already adds `deletedAt: null`; it is set here for
      // parity with the task list's own builder (src/lib/tasks/list-query.ts) and for tests that mock prisma.
      where.deletedAt = null
      if (input.status) where.status = input.status
      if (input.priority) where.priority = input.priority
      if (input.relatedType) where.relatedType = input.relatedType
      if (assignee) where.assignedTo = assignee
      const due = dateRange(input.dueAfter, input.dueBefore, ctx.timezone)
      if (due) where.dueDate = due
      if (input.state === "open") where.AND = [openTaskWhere()]
      if (input.state === "done") where.AND = [{ status: { in: [...TASK_DONE_STATUSES] } }]
      if (input.state === "overdue") where.AND = [overdueTaskWhere(now)]
      return where
    }
    case "ticket": {
      if (input.status) where.status = input.status
      if (input.priority) where.priority = input.priority
      if (input.category) where.category = input.category
      if (input.companyId) where.companyId = input.companyId
      if (input.contactId) where.contactId = input.contactId
      if (assignee) where.assignedTo = assignee
      if (created) where.createdAt = created
      if (input.state === "open") where.AND = [openTicketWhere()]
      if (input.state === "closed") where.AND = [{ status: { in: [...TICKET_CLOSED_STATUSES] } }]
      if (input.state === "overdue") where.AND = [openTicketWhere(), { slaDueAt: { lt: now } }]
      return where
    }
    case "lead": {
      if (input.status) where.status = input.status
      if (input.source) where.source = input.source
      if (assignee) where.assignedTo = assignee
      if (created) where.createdAt = created
      if (input.minScore != null) where.score = { gte: input.minScore }
      if (input.state === "open") where.AND = [{ status: { notIn: [...LEAD_CLOSED_STATUSES] } }]
      if (input.state === "closed") where.AND = [{ status: { in: [...LEAD_CLOSED_STATUSES] } }]
      return where
    }
    case "quote": {
      if (input.status) where.status = input.status
      if (input.companyId) where.companyId = input.companyId
      if (created) where.createdAt = created
      const amount = numberRange(input.minAmount, input.maxAmount)
      if (amount) where.totalAmount = amount
      // Waiting = sent and not answered; expired is read from its date: nothing flips the stored status.
      if (input.state === "waiting") where.AND = [{ status: { in: ["sent", "viewed"] } }]
      if (input.state === "expired") where.AND = [{ status: { notIn: ["accepted", "rejected"] } }, { validUntil: { lt: now } }]
      return where
    }
    case "contact": {
      if (input.companyId) where.companyId = input.companyId
      if (input.category) where.category = input.category
      if (typeof input.isActive === "boolean") where.isActive = input.isActive
      if (input.tag) where.tags = { has: input.tag }
      if (input.search) {
        where.OR = [
          { fullName: { contains: input.search, mode: "insensitive" } },
          { email: { contains: input.search, mode: "insensitive" } },
        ]
      }
      return where
    }
    case "company": {
      if (input.category) where.category = input.category
      if (input.search) where.name = { contains: input.search, mode: "insensitive" }
      if (created) where.createdAt = created
      return where
    }
  }
}

async function stageSpellings(orgId: string, stage: string): Promise<string[]> {
  const stages = await prisma.pipelineStage.findMany({
    where: { organizationId: orgId, OR: [{ name: { equals: stage, mode: "insensitive" } }, { displayName: { equals: stage, mode: "insensitive" } }] },
    select: { name: true },
  }) as Array<{ name: string }>
  // The board's own translation of a default stage («Təklif» for PROPOSAL) is a name of it too.
  return [...new Set([stage, ...stages.map((row) => row.name), ...stagesNamed(stage)])]
}

/** The filter as this person's own screen would apply it; null — the screen shows nothing. */
export async function recordWhere(entity: ReadEntityType, input: any, ctx: ReadCtx): Promise<Record<string, any> | null> {
  return visibleWhere(entity, await filterWhere(entity, input, ctx), ctx)
}

/* ─── Per-entity builders ─────────────────────────────────────────────────── */

async function listInvoices(input: any, ctx: ReadCtx): Promise<ReadResultData> {
  const scoped = await recordWhere("invoice", input, ctx)
  if (!scoped) return buildResult("invoice", [], 0, "/invoices")

  const take = clampLimit(input.limit)
  const [records, total] = await Promise.all([
    prisma.invoice.findMany({
      where: scoped,
      orderBy: input.sort === "largest" ? [{ totalAmount: "desc" }, { issueDate: "desc" }] : { issueDate: "desc" },
      take,
      select: { id: true, invoiceNumber: true, status: true, totalAmount: true, currency: true, issueDate: true },
    }),
    prisma.invoice.count({ where: scoped }),
  ])
  const amounts = await sumsOf("invoice", "totalAmount", scoped)

  const rows: ReadResultRow[] = records.map((r: any) => ({
    id: r.id,
    href: `/invoices/${r.id}`,
    cells: {
      invoiceNumber: r.invoiceNumber,
      status: r.status,
      totalAmount: decimalToNumber(r.totalAmount),
      currency: r.currency,
      issueDate: isoOrNull(r.issueDate),
    },
  }))
  return buildResult("invoice", rows, total, "/invoices", amounts)
}

/** Biggest first, soonest to close first, or newest first — the order the question asked for, not always the newest. */
function dealOrder(sort: unknown) {
  if (sort === "largest") return [{ valueAmount: "desc" as const }, { createdAt: "desc" as const }]
  if (sort === "closing") return [{ expectedClose: { sort: "asc" as const, nulls: "last" as const } }, { createdAt: "desc" as const }]
  return { createdAt: "desc" as const }
}

async function listDeals(input: any, ctx: ReadCtx): Promise<ReadResultData> {
  const scoped = await recordWhere("deal", input, ctx)
  if (!scoped) return buildResult("deal", [], 0, "/deals")

  const take = clampLimit(input.limit)
  const [records, total] = await Promise.all([
    prisma.deal.findMany({
      where: scoped,
      orderBy: dealOrder(input.sort),
      take,
      select: { id: true, name: true, stage: true, valueAmount: true, currency: true, expectedClose: true },
    }),
    prisma.deal.count({ where: scoped }),
  ])
  const amounts = await sumsOf("deal", "valueAmount", scoped)

  const rows: ReadResultRow[] = records.map((r: any) => ({
    id: r.id,
    href: `/deals/${r.id}`,
    cells: {
      name: r.name,
      stage: ctx.locale ? shownStage(r.stage, null, ctx.locale) : r.stage,
      valueAmount: decimalToNumber(r.valueAmount),
      currency: r.currency,
      expectedClose: isoOrNull(r.expectedClose),
    },
  }))
  return buildResult("deal", rows, total, "/deals", amounts)
}

async function listTasks(input: any, ctx: ReadCtx): Promise<ReadResultData> {
  const scoped = await recordWhere("task", input, ctx)
  if (!scoped) return buildResult("task", [], 0, "/tasks")

  const take = clampLimit(input.limit)
  const [records, total] = await Promise.all([
    prisma.task.findMany({
      where: scoped,
      orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }],
      take,
      select: { id: true, title: true, status: true, priority: true, dueDate: true },
    }),
    prisma.task.count({ where: scoped }),
  ])

  const rows: ReadResultRow[] = records.map((r: any) => ({
    id: r.id,
    href: `/tasks/${r.id}`,
    cells: {
      title: r.title,
      status: r.status,
      priority: r.priority,
      dueDate: isoOrNull(r.dueDate),
    },
  }))
  return buildResult("task", rows, total, "/tasks")
}

async function listTickets(input: any, ctx: ReadCtx): Promise<ReadResultData> {
  const scoped = await recordWhere("ticket", input, ctx)
  if (!scoped) return buildResult("ticket", [], 0, "/tickets")

  const take = clampLimit(input.limit)
  const [records, total] = await Promise.all([
    prisma.ticket.findMany({
      where: scoped,
      orderBy: { createdAt: "desc" },
      take,
      select: { id: true, ticketNumber: true, subject: true, status: true, priority: true },
    }),
    prisma.ticket.count({ where: scoped }),
  ])

  const rows: ReadResultRow[] = records.map((r: any) => ({
    id: r.id,
    href: `/tickets/${r.id}`,
    cells: {
      ticketNumber: r.ticketNumber,
      subject: r.subject,
      status: r.status,
      priority: r.priority,
    },
  }))
  return buildResult("ticket", rows, total, "/tickets")
}

async function listContacts(input: any, ctx: ReadCtx): Promise<ReadResultData> {
  const scoped = await recordWhere("contact", input, ctx)
  if (!scoped) return buildResult("contact", [], 0, "/contacts")

  const take = clampLimit(input.limit)
  const [records, total] = await Promise.all([
    prisma.contact.findMany({
      where: scoped,
      orderBy: { createdAt: "desc" },
      take,
      select: { id: true, fullName: true, email: true, phone: true, category: true },
    }),
    prisma.contact.count({ where: scoped }),
  ])

  const rows: ReadResultRow[] = records.map((r: any) => ({
    id: r.id,
    href: `/contacts/${r.id}`,
    cells: {
      fullName: r.fullName,
      email: r.email,
      phone: r.phone,
      category: r.category,
    },
  }))
  return buildResult("contact", rows, total, "/contacts")
}

async function listLeads(input: any, ctx: ReadCtx): Promise<ReadResultData> {
  const scoped = await recordWhere("lead", input, ctx)
  if (!scoped) return buildResult("lead", [], 0, "/leads")
  const take = clampLimit(input.limit)
  const [records, total] = await Promise.all([
    prisma.lead.findMany({
      where: scoped,
      orderBy: { createdAt: "desc" },
      take,
      select: { id: true, contactName: true, companyName: true, status: true, source: true, score: true, createdAt: true },
    }),
    prisma.lead.count({ where: scoped }),
  ])
  const rows: ReadResultRow[] = records.map((r: any) => ({
    id: r.id,
    href: `/leads/${r.id}`,
    cells: { contactName: r.contactName, companyName: r.companyName, status: r.status, source: r.source, score: r.score, createdAt: isoOrNull(r.createdAt) },
  }))
  return buildResult("lead", rows, total, "/leads")
}

async function listQuotes(input: any, ctx: ReadCtx): Promise<ReadResultData> {
  const scoped = await recordWhere("quote", input, ctx)
  if (!scoped) return buildResult("quote", [], 0, "/quotes")
  const take = clampLimit(input.limit)
  const [records, total] = await Promise.all([
    prisma.quote.findMany({
      where: scoped,
      orderBy: input.sort === "largest" ? [{ totalAmount: "desc" }, { createdAt: "desc" }] : { createdAt: "desc" },
      take,
      select: {
        id: true, quoteNumber: true, status: true, totalAmount: true, currency: true, validUntil: true, customerName: true,
        company: { select: { name: true } }, contact: { select: { fullName: true } }, deal: { select: { company: { select: { name: true } } } },
      },
    }),
    prisma.quote.count({ where: scoped }),
  ])
  const amounts = await sumsOf("quote", "totalAmount", scoped)
  const rows: ReadResultRow[] = records.map((r: any) => ({
    id: r.id,
    href: `/quotes/${r.id}`,
    cells: { quoteNumber: r.quoteNumber, customer: quoteBuyerName(r), status: r.status, totalAmount: decimalToNumber(r.totalAmount), currency: r.currency, validUntil: isoOrNull(r.validUntil) },
  }))
  return buildResult("quote", rows, total, "/quotes", amounts)
}

async function listCompanies(input: any, ctx: ReadCtx): Promise<ReadResultData> {
  const scoped = await recordWhere("company", input, ctx)
  if (!scoped) return buildResult("company", [], 0, "/companies")
  const take = clampLimit(input.limit)
  const [records, total] = await Promise.all([
    prisma.company.findMany({ where: scoped, orderBy: { createdAt: "desc" }, take, select: { id: true, name: true, category: true, industry: true, city: true } }),
    prisma.company.count({ where: scoped }),
  ])
  const rows: ReadResultRow[] = records.map((r: any) => ({
    id: r.id,
    href: `/companies/${r.id}`,
    cells: { name: r.name, category: r.category, industry: r.industry, city: r.city },
  }))
  return buildResult("company", rows, total, "/companies")
}

/* ─── Dispatcher ──────────────────────────────────────────────────────────── */

export async function executeReadTool(
  toolName: string,
  input: Record<string, any>,
  orgId: string,
  userId: string,
  role?: Role,
  timezone = "UTC",
  locale?: ReplyLocale,
): Promise<ToolResult> {
  const schema = READ_TOOL_SCHEMAS[toolName as keyof typeof READ_TOOL_SCHEMAS]
  if (!schema) return { success: false, error: `Unknown read tool: ${toolName}` }

  const permission = READ_TOOL_PERMISSION[toolName]
  if (!role || !permission || !canRead(role, permission)) {
    return { success: false, error: "This CRM list is not permitted for your role." }
  }
  // A field the role must not see cannot be picked out of a row the model
  // has already read, so a role with any hidden field on this entity gets no
  // list at all - the same fail-closed rule as the voice reads.
  const entity = READ_TOOL_ENTITY[toolName]
  try {
    if (!entity || !await canUseVoiceDataFields(orgId, role, [entity])) {
      return { success: false, error: "ACCESS_SCOPE_UNAVAILABLE" }
    }
  } catch {
    return { success: false, error: "ACCESS_SCOPE_UNAVAILABLE" }
  }

  const parsed = schema.safeParse(input ?? {})
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".") || "filter"}: ${i.message}`).join("; ")
    return { success: false, error: `Invalid filter: ${msg}` }
  }
  const filter = parsed.data as any
  const ctx: ReadCtx = { orgId, userId, role, timezone, locale }

  try {
    let data: ReadResultData
    switch (toolName) {
      case "list_invoices":
        data = await listInvoices(filter, ctx)
        break
      case "list_deals":
        data = await listDeals(filter, ctx)
        break
      case "list_tasks":
        data = await listTasks(filter, ctx)
        break
      case "list_tickets":
        data = await listTickets(filter, ctx)
        break
      case "list_contacts":
        data = await listContacts(filter, ctx)
        break
      case "list_leads":
        data = await listLeads(filter, ctx)
        break
      case "list_quotes":
        data = await listQuotes(filter, ctx)
        break
      case "list_companies":
        data = await listCompanies(filter, ctx)
        break
      default:
        return { success: false, error: `Unknown read tool: ${toolName}` }
    }
    // Audit: entity + row count only. NEVER log the free-text `search` value (PII).
    logAudit(orgId, "ai_read", toolName, "", `AI read: ${data.entityType} (${data.returned} rows)`)
    return { success: true, data }
  } catch (err: any) {
    console.error(`Read tool error [${toolName}]:`, err)
    return { success: false, error: err.message || "Read failed" }
  }
}
