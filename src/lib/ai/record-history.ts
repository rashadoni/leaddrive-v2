import { z } from "zod"
import type { Tool } from "@anthropic-ai/sdk/resources/messages"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { canRead, type Role } from "@/lib/permissions"
import { isManagerOrAbove } from "@/lib/constants"
import { canUseVoiceDataFields } from "@/lib/ai/voice/field-access"
import { localDateTimeToUtc } from "@/lib/timezone"
import { READ_TOOL_PERMISSION, READ_TOOL_MODULE, type ReadEntityType } from "./read-tools"
import { recordWhere, type ReadCtx } from "./read-tool-executor"
import { shownStage } from "./stage-labels"
import type { ToolResult } from "./tool-executor"

/**
 * What happened to a record, and what was done about it — the two questions after «how many» (owner 2026-12-15,
 * «Да, по рекомендациям», step 3). Only for a record the person may open: the same `recordWhere` as their own list,
 * so a salesperson asks about their own deal and not a colleague's. Values of changed fields are not told: only which
 * fields changed, who changed them and when; a stage move tells from, to and the amount, as the deal's own history does.
 */
const ENTITIES = ["deal", "lead", "task", "ticket", "invoice", "quote", "contact", "company"] as const
type Entity = (typeof ENTITIES)[number]
const LIST_TOOL: Record<Entity, string> = {
  deal: "list_deals", lead: "list_leads", task: "list_tasks", ticket: "list_tickets", invoice: "list_invoices",
  quote: "list_quotes", contact: "list_contacts", company: "list_companies",
}
const ROUTE: Record<Entity, string> = {
  deal: "/deals", lead: "/leads", task: "/tasks", ticket: "/tickets", invoice: "/invoices", quote: "/quotes",
  contact: "/contacts", company: "/companies",
}
const NAME_FIELD: Record<Entity, string> = {
  deal: "name", lead: "contactName", task: "title", ticket: "subject", invoice: "invoiceNumber", quote: "quoteNumber",
  contact: "fullName", company: "name",
}
const MAX_EVENTS = 50
export const historyEntityModule = (entity: Entity) => READ_TOOL_MODULE[LIST_TOOL[entity]]

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const historyInput = z.object({ entity: z.enum(ENTITIES), id: z.string().min(1) }).strict()
const activitiesInput = z.object({
  entity: z.enum(ENTITIES).optional(),
  id: z.string().min(1).optional(),
  type: z.enum(["call", "email", "meeting", "note", "task"]).optional(),
  dateFrom: dateKey.optional(),
  dateTo: dateKey.optional(),
  mine: z.boolean().optional(),
  limit: z.number().int().positive().optional(),
}).strict().refine((value) => Boolean(value.entity) === Boolean(value.id), "entity and id go together")

export const RECORD_HISTORY_TOOL: Tool = {
  name: "record_history",
  description:
    "What happened to one CRM record: stage moves with amounts, who changed which fields and when, a quote's sending, opening and answer. Use for «when did this deal move», «who changed it», «what happened with this quote». Needs the record's id from a list_* result or find_record. Field values are not given, only their names.",
  input_schema: {
    type: "object" as const,
    properties: { entity: { type: "string", enum: [...ENTITIES] }, id: { type: "string" } },
    required: ["entity", "id"],
  },
}

export const ACTIVITIES_TOOL: Tool = {
  name: "list_activities",
  description:
    "Calls, e-mails, meetings and notes recorded in the CRM: of one record (entity and id), or by date and type. Use for «when did we last call them», «what meetings this week». Without a record a salesperson sees only their own.",
  input_schema: {
    type: "object" as const,
    properties: {
      entity: { type: "string", enum: [...ENTITIES] },
      id: { type: "string" },
      type: { type: "string", enum: ["call", "email", "meeting", "note", "task"] },
      dateFrom: { type: "string", description: "ISO date, inclusive" },
      dateTo: { type: "string", description: "ISO date, inclusive" },
      mine: { type: "boolean", description: "Only what the current user recorded" },
      limit: { type: "number", description: "1-50, default 20" },
    },
  },
}

type Ctx = ReadCtx & { role: Role }
type Row = Record<string, unknown>

/** The record, if this person's own list would show it; null otherwise — never a hint that it exists. */
/** The record if its own list would show it to this person; also asked before an assistant writes to it (src/lib/mcp). */
export async function openableRecord(entity: Entity, id: string, ctx: Ctx): Promise<Row | null | "denied"> {
  if (!canRead(ctx.role, READ_TOOL_PERMISSION[LIST_TOOL[entity]])) return "denied"
  if (!await canUseVoiceDataFields(ctx.orgId, ctx.role, [entity as ReadEntityType]).catch(() => false)) return "denied"
  const where = await recordWhere(entity as ReadEntityType, {}, ctx)
  if (!where) return null
  const delegate = (prisma as unknown as Record<string, { findFirst(args: unknown): Promise<Row | null> }>)[entity]
  return delegate.findFirst({ where: { AND: [where, { id }] }, select: { id: true, [NAME_FIELD[entity]]: true } })
}

async function peopleNames(orgId: string, ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]
  if (wanted.length === 0) return new Map()
  const people = await prisma.user.findMany({ where: { organizationId: orgId, id: { in: wanted } }, select: { id: true, name: true } }) as Array<{ id: string; name: string | null }>
  return new Map(people.map((person) => [person.id, person.name ?? person.id]))
}

const changedFields = (value: unknown): string[] =>
  value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value as Row).slice(0, 12) : []

export async function executeRecordHistory(input: unknown, ctx: Ctx): Promise<ToolResult> {
  const parsed = historyInput.safeParse(input ?? {})
  if (!parsed.success) return { success: false, error: "Invalid record: entity and id are required." }
  const { entity, id } = parsed.data
  const record = await openableRecord(entity, id, ctx)
  if (record === "denied") return { success: false, error: "This record type is not permitted for your role." }
  if (!record) return { success: false, error: "RECORD_NOT_FOUND" }

  const [audits, moves, quoteEvents] = await Promise.all([
    prisma.auditLog.findMany({
      where: { organizationId: ctx.orgId, entityType: entity, entityId: id, action: { not: "ai_read" } },
      orderBy: { createdAt: "desc" }, take: MAX_EVENTS,
      select: { action: true, userId: true, createdAt: true, newValue: true },
    }) as Promise<Array<{ action: string; userId: string | null; createdAt: Date; newValue: unknown }>>,
    entity === "deal"
      ? prisma.pipelineStageTransition.findMany({
          where: { organizationId: ctx.orgId, dealId: id }, orderBy: { transitionedAt: "desc" }, take: MAX_EVENTS,
          select: { fromStage: true, toStage: true, toAmount: true, currency: true, transitionedAt: true, transitionType: true, actorUserId: true },
        }) as Promise<Array<{ fromStage: string | null; toStage: string; toAmount: unknown; currency: string; transitionedAt: Date; transitionType: string; actorUserId: string | null }>>
      : Promise.resolve([]),
    entity === "quote"
      ? prisma.quoteEvent.findMany({
          where: { organizationId: ctx.orgId, quoteId: id }, orderBy: { createdAt: "desc" }, take: MAX_EVENTS,
          select: { kind: true, channel: true, userId: true, createdAt: true },
        }) as Promise<Array<{ kind: string; channel: string | null; userId: string | null; createdAt: Date }>>
      : Promise.resolve([]),
  ])
  const names = await peopleNames(ctx.orgId, [...audits.map((a) => a.userId), ...moves.map((m) => m.actorUserId), ...quoteEvents.map((q) => q.userId)])
  // Stages as the board names them («Təklif»), not as they are stored («PROPOSAL»).
  const stageRows = moves.length > 0
    ? await prisma.pipelineStage.findMany({ where: { organizationId: ctx.orgId }, select: { name: true, displayName: true } }) as Array<{ name: string; displayName: string | null }>
    : []
  const shown = new Map(stageRows.map((row) => [row.name, row.displayName]))
  const stage = (name: string | null) => (name ? shownStage(name, shown.get(name), ctx.locale ?? "en") : null)
  const who = (userId: string | null) => (userId ? names.get(userId) ?? null : null)
  const events = [
    ...moves.map((move) => ({ at: move.transitionedAt.toISOString(), kind: `stage_${move.transitionType}`, from: stage(move.fromStage), to: stage(move.toStage), amount: { currency: move.currency, amount: decimalToNumber(move.toAmount as never) }, who: who(move.actorUserId) })),
    ...quoteEvents.map((event) => ({ at: event.createdAt.toISOString(), kind: `quote_${event.kind}`, channel: event.channel, who: who(event.userId) })),
    ...audits.map((audit) => ({ at: audit.createdAt.toISOString(), kind: audit.action, fields: changedFields(audit.newValue), who: who(audit.userId) })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX_EVENTS)
  return { success: true, data: { entity, id, name: record[NAME_FIELD[entity]] ?? null, href: `${ROUTE[entity]}/${id}`, events } }
}

export async function executeActivities(input: unknown, ctx: Ctx): Promise<ToolResult> {
  const parsed = activitiesInput.safeParse(input ?? {})
  if (!parsed.success) return { success: false, error: `Invalid filter: ${parsed.error.issues.map((issue) => issue.message).join("; ")}` }
  const filter = parsed.data
  const where: Record<string, unknown> = { organizationId: ctx.orgId }
  if (filter.entity && filter.id) {
    const record = await openableRecord(filter.entity, filter.id, ctx)
    if (record === "denied") return { success: false, error: "This record type is not permitted for your role." }
    if (!record) return { success: false, error: "RECORD_NOT_FOUND" }
    where.OR = filter.entity === "contact" ? [{ contactId: filter.id }, { relatedType: "contact", relatedId: filter.id }]
      : filter.entity === "company" ? [{ companyId: filter.id }, { relatedType: "company", relatedId: filter.id }]
      : [{ relatedType: filter.entity, relatedId: filter.id }]
  } else if (!isManagerOrAbove(ctx.role)) {
    // Without a record the activity feed is the organization's; below manager it is one's own.
    where.createdBy = ctx.userId
  }
  if (filter.mine) where.createdBy = ctx.userId
  if (filter.type) where.type = filter.type
  if (filter.dateFrom || filter.dateTo) {
    where.createdAt = {
      ...(filter.dateFrom ? { gte: localDateTimeToUtc(`${filter.dateFrom}T00:00`, ctx.timezone) } : {}),
      ...(filter.dateTo ? { lt: new Date(localDateTimeToUtc(`${filter.dateTo}T00:00`, ctx.timezone).getTime() + 86_400_000) } : {}),
    }
  }
  const take = Math.min(Math.max(1, Math.floor(filter.limit ?? 20)), 50)
  const [rows, total] = await Promise.all([
    prisma.activity.findMany({
      where, orderBy: { createdAt: "desc" }, take,
      select: { id: true, type: true, subject: true, createdBy: true, createdAt: true, scheduledAt: true, completedAt: true, relatedType: true, relatedId: true, contactId: true },
    }) as Promise<Array<{ id: string; type: string; subject: string | null; createdBy: string | null; createdAt: Date; scheduledAt: Date | null; completedAt: Date | null; relatedType: string | null; relatedId: string | null; contactId: string | null }>>,
    prisma.activity.count({ where }) as Promise<number>,
  ])
  const names = await peopleNames(ctx.orgId, rows.map((row) => row.createdBy))
  const recordHref = (row: (typeof rows)[number]) => {
    const type = row.relatedType as Entity | null
    if (type && row.relatedId && ROUTE[type]) return `${ROUTE[type]}/${row.relatedId}`
    return row.contactId ? `/contacts/${row.contactId}` : null
  }
  return {
    success: true,
    data: {
      total,
      returned: rows.length,
      activities: rows.map((row) => ({
        type: row.type, subject: row.subject, at: (row.completedAt ?? row.scheduledAt ?? row.createdAt).toISOString(),
        who: row.createdBy ? names.get(row.createdBy) ?? null : null, href: recordHref(row),
      })),
    },
  }
}
