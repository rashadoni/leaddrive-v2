import { z } from "zod"
import type { Tool } from "@anthropic-ai/sdk/resources/messages"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { canRead, type Role } from "@/lib/permissions"
import { canUseVoiceDataFields } from "@/lib/ai/voice/field-access"
import { dateInputValueInTimezone } from "@/lib/timezone"
import { READ_TOOL_SCHEMAS, READ_TOOL_PERMISSION, READ_TOOL_MODULE, type ReadEntityType } from "./read-tools"
import { recordWhere, type ReadCtx } from "./read-tool-executor"
import { shownStage } from "./stage-labels"
import type { ToolResult } from "./tool-executor"

/**
 * How many, and for how much — by the same filters as the lists and the same rules as the screens (lib/crm-metrics).
 *
 * The model asks; it never counts. The answer carries what it counted (`counted`), the filter as the server applied it,
 * each currency on its own line (there are no exchange rates) and, with `groupBy`, one line per stage, status, person,
 * source, pipeline or month. A person sees only what their own list shows them; a figure the role cannot see on screen
 * — the amount of an entity with a hidden field — is not counted at all.
 */
const ENTITIES = ["deal", "lead", "task", "ticket", "invoice", "quote"] as const
type Entity = (typeof ENTITIES)[number]
const LIST_TOOL: Record<Entity, keyof typeof READ_TOOL_SCHEMAS> = {
  deal: "list_deals", lead: "list_leads", task: "list_tasks", ticket: "list_tickets", invoice: "list_invoices", quote: "list_quotes",
}
const MODEL: Record<Entity, string> = { deal: "deal", lead: "lead", task: "task", ticket: "ticket", invoice: "invoice", quote: "quote" }
/** The money of a row; leads and tasks have none. An owed invoice is counted by what is still owed. */
const AMOUNT: Record<Entity, string | null> = { deal: "valueAmount", lead: null, task: null, ticket: null, invoice: "totalAmount", quote: "totalAmount" }
const GROUP_FIELD: Record<string, Partial<Record<Entity, string>>> = {
  stage: { deal: "stage" },
  status: { lead: "status", task: "status", ticket: "status", invoice: "status", quote: "status" },
  owner: { deal: "assignedTo", lead: "assignedTo", task: "assignedTo", ticket: "assignedTo" },
  source: { lead: "source" },
  pipeline: { deal: "pipelineId" },
  priority: { task: "priority", ticket: "priority" },
  month: { deal: "createdAt", lead: "createdAt", task: "createdAt", ticket: "createdAt", invoice: "issueDate", quote: "createdAt" },
}
/** Rows read to group by month; past it the answer says it could not. */
const MONTH_ROWS = 20_000

const countInput = z.object({
  entity: z.enum(ENTITIES),
  groupBy: z.enum(["stage", "status", "owner", "source", "pipeline", "priority", "month"]).optional(),
  filter: z.record(z.string(), z.unknown()).optional(),
}).strict()

export const COUNT_RECORDS_TOOL: Tool = {
  name: "count_records",
  description:
    "Count CRM records and add up their amounts, with the same filters as the list_* tools and the same rules as the CRM screens (open, won, overdue…). Optional groupBy splits the figure by stage, status, owner, source, pipeline, priority or month. Use for how many / how much questions about deals, leads, tasks, tickets, invoices or quotes; then name the records with the matching list_* tool when the user wants them. Amounts come per currency and are never added across currencies.",
  input_schema: {
    type: "object" as const,
    properties: {
      entity: { type: "string", enum: [...ENTITIES] },
      groupBy: { type: "string", enum: ["stage", "status", "owner", "source", "pipeline", "priority", "month"] },
      filter: { type: "object", description: "The filter of the matching list_* tool (list_deals for deal, …), without limit." },
    },
    required: ["entity"],
  },
}

export const countEntityModule = (entity: Entity) => READ_TOOL_MODULE[LIST_TOOL[entity]]

type Money = { currency: string; amount: number }
type Group = { key: string; label: string; count: number; amounts: Money[] }

function addMoney(into: Map<string, number>, currency: string | null, amount: unknown) {
  const code = (currency || "AZN").toUpperCase()
  into.set(code, (into.get(code) ?? 0) + decimalToNumber(amount as never))
}
const moneyOf = (sums: Map<string, number>): Money[] => [...sums].map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 })).sort((a, b) => b.amount - a.amount)

export async function executeCountRecords(input: unknown, ctx: ReadCtx & { role: Role }): Promise<ToolResult> {
  const parsed = countInput.safeParse(input ?? {})
  if (!parsed.success) return { success: false, error: `Invalid count: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` }
  const { entity, groupBy } = parsed.data
  const listTool = LIST_TOOL[entity]
  if (!canRead(ctx.role, READ_TOOL_PERMISSION[listTool])) return { success: false, error: "This CRM figure is not permitted for your role." }
  if (!await canUseVoiceDataFields(ctx.orgId, ctx.role, [entity as ReadEntityType]).catch(() => false)) return { success: false, error: "ACCESS_SCOPE_UNAVAILABLE" }
  const filter = READ_TOOL_SCHEMAS[listTool].safeParse({ ...(parsed.data.filter ?? {}) })
  if (!filter.success) return { success: false, error: `Invalid filter: ${filter.error.issues.map((i) => `${i.path.join(".") || "filter"}: ${i.message}`).join("; ")}` }
  const field = groupBy ? GROUP_FIELD[groupBy][entity] : undefined
  if (groupBy && !field) return { success: false, error: `A ${entity} cannot be grouped by ${groupBy}.` }

  const where = await recordWhere(entity as ReadEntityType, filter.data, ctx)
  const answer = { entity, counted: { ...filter.data }, groupBy: groupBy ?? null }
  if (!where) return { success: true, data: { ...answer, count: 0, amounts: [], groups: groupBy ? [] : undefined } }

  type Rows = Array<Record<string, any>> // eslint-disable-line @typescript-eslint/no-explicit-any -- Prisma rows of six models
  const delegate = (prisma as unknown as Record<string, { count(args: unknown): Promise<number>; groupBy(args: unknown): Promise<Rows>; findMany(args: unknown): Promise<Rows> }>)[MODEL[entity]]
  const owedInvoice = entity === "invoice" && (filter.data as { state?: string }).state
  const amountField = owedInvoice ? "balanceDue" : AMOUNT[entity]
  const currencyField = amountField ? "currency" : null

  // Totals: one count, and the amount per currency.
  const [count, totals] = await Promise.all([
    delegate.count({ where }),
    amountField ? delegate.groupBy({ by: [currencyField], where, _sum: { [amountField]: true } }) : Promise.resolve([] as Rows),
  ])
  const total = new Map<string, number>()
  for (const row of totals) addMoney(total, row.currency, row._sum?.[amountField!])
  if (!groupBy) return { success: true, data: { ...answer, count, amounts: moneyOf(total) } }

  const groups = new Map<string, { count: number; sums: Map<string, number> }>()
  const into = (key: string, n: number, currency?: string | null, amount?: unknown) => {
    const group = groups.get(key) ?? { count: 0, sums: new Map<string, number>() }
    group.count += n
    if (amountField && amount != null) addMoney(group.sums, currency ?? null, amount)
    groups.set(key, group)
  }
  if (groupBy === "month") {
    const rows = await delegate.findMany({ where, take: MONTH_ROWS + 1, select: { [field!]: true, ...(amountField ? { [amountField]: true, currency: true } : {}) } })
    if (rows.length > MONTH_ROWS) return { success: false, error: `More than ${MONTH_ROWS} records: narrow the period before grouping by month.` }
    for (const row of rows) into(row[field!] ? dateInputValueInTimezone(row[field!], ctx.timezone).slice(0, 7) : "none", 1, row.currency, amountField ? row[amountField] : null)
  } else {
    const rows = await delegate.groupBy({ by: amountField ? [field, "currency"] : [field], where, _count: { _all: true }, ...(amountField ? { _sum: { [amountField]: true } } : {}) })
    for (const row of rows) into(row[field!] == null ? "none" : String(row[field!]), row._count._all, row.currency, amountField ? row._sum?.[amountField] : null)
  }

  const labels = await groupLabels(groupBy, [...groups.keys()], ctx.orgId, ctx.locale ?? "en")
  const out: Group[] = [...groups].map(([key, group]) => ({ key, label: labels.get(key) ?? (key === "none" ? "—" : key), count: group.count, amounts: moneyOf(group.sums) }))
  out.sort((a, b) => (groupBy === "month" ? a.key.localeCompare(b.key) : b.count - a.count))
  return { success: true, data: { ...answer, count, amounts: moneyOf(total), groups: out } }
}

/** People by name, stages by the name the board shows, pipelines by theirs; «none» is unassigned or not filled in. */
async function groupLabels(groupBy: string, keys: string[], orgId: string, locale: "az" | "ru" | "en"): Promise<Map<string, string>> {
  const ids = keys.filter((key) => key !== "none")
  if (ids.length === 0) return new Map()
  if (groupBy === "owner") {
    const people = await prisma.user.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, name: true } }) as Array<{ id: string; name: string | null }>
    return new Map(people.map((person) => [person.id, person.name ?? person.id]))
  }
  if (groupBy === "stage") {
    const stages = await prisma.pipelineStage.findMany({ where: { organizationId: orgId, name: { in: ids } }, select: { name: true, displayName: true } }) as Array<{ name: string; displayName: string | null }>
    const known = new Map(stages.map((stage) => [stage.name, stage.displayName]))
    return new Map(ids.map((name) => [name, shownStage(name, known.get(name), locale)]))
  }
  if (groupBy === "pipeline") {
    const pipelines = await prisma.pipeline.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, name: true } }) as Array<{ id: string; name: string }>
    return new Map(pipelines.map((pipeline) => [pipeline.id, pipeline.name]))
  }
  return new Map()
}
