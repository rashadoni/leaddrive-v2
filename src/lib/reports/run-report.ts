/**
 * Runs a report of the builder as one person — for the screen, for the Excel file and for the mailing alike.
 *
 * A report shows its reader what their own lists would: the section must be open to them (role, the organization's
 * modules, the person's hidden sections), a record they do not see in its list is not counted, and a field hidden from
 * their role is refused. Until 2026-12-25 the builder asked none of this.
 */
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { getOrgModuleContext, moduleAccessDenial } from "@/lib/api-auth"
import { shownStage, stagesNamed } from "@/lib/ai/stage-labels"
import { reportingZone } from "@/lib/crm-metrics"
import { isManagerOrAbove } from "@/lib/constants"
import { isFieldVisible, requireFieldPermissions } from "@/lib/field-filter"
import { containsInsensitive } from "@/lib/list-view"
import type { Role } from "@/lib/permissions"
import { DATE_RANGE_PRESETS, resolveDatePreset, type DateRangePreset } from "@/lib/report-engine"
import { applyRecordFilter } from "@/lib/sharing-rules"
import { zoneDay } from "@/lib/sequence-touch-digest"
import { buildTaskListWhere, parseTaskListFilters } from "@/lib/tasks/list-query"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { localDateTimeToUtc } from "@/lib/timezone"
import type { Locale } from "@/i18n/routing"
import { inOrderOf, sortByValue } from "@/lib/list-own-sort"
import { accessibleCallWhere } from "@/lib/calls/access"
import { notDemoCall } from "@/lib/call-quality/run"
import { hiddenChannelIdsFor, visibleChannelWhere } from "@/lib/inbox/channel-access"
import { resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { scopedVisitWhere } from "@/lib/mtm/visit-scope"
import { COUNT_COLUMN, REPORT_ENTITIES, ReportError, isOwnColumn, reportField, type ReportDefinition, type ReportField, type ReportFilter } from "./fields"
import { loadOwnReportFields, ownCell, ownCondition, ownGroups, type OwnReportField } from "./own-columns"
import { codeWords, reportWords } from "./report-words"

export interface ReportReader { orgId: string; userId: string; role: Role; hiddenModules?: string[]; hiddenChannelConfigIds?: string[]; agentId?: string | null }

export type ReportCell = string | number | Date | null
export interface ReportColumn {
  key: string
  type: "string" | "number" | "date"
  /** The name of a field of the company's own; the others are named by the screen. */
  label?: string
}
export interface ReportResult {
  columns: ReportColumn[]
  rows: Array<Record<string, ReportCell>>
  /** How many records match, however many rows are returned. */
  total: number
  grouped: boolean
  /** Rows were left out: more matched than a file or a screen takes. */
  truncated: boolean
}

/** The number of records in a group. */
export { COUNT_COLUMN }
/** Records read one by one, where the database cannot sort or group by a value of the company's own field. */
export const OWN_ROWS_MAX = 20_000
/** Rows of one file. */
export const REPORT_FILE_ROWS = 10_000

/* eslint-disable @typescript-eslint/no-explicit-any -- the model is chosen by name */
type Where = Record<string, any>

const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/** The first moment of a day, in the terms the field is kept in. */
function dayStart(field: ReportField, day: string, zone: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) throw new ReportError("BAD_FILTER", field.name)
  return field.moment ? localDateTimeToUtc(`${day}T00:00`, zone) : new Date(`${day}T00:00:00Z`)
}

/** «2026-12-25», or «25.12.2026» as it is written here. */
function dayOf(value: string): string {
  const local = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value.trim())
  return local ? `${local[3]}-${local[2].padStart(2, "0")}-${local[1].padStart(2, "0")}` : value.trim().slice(0, 10)
}

/** The first and the last day of a named period, on the organization's calendar. */
function presetDays(field: ReportField, preset: string, zone: string, now: Date): [string, string] {
  if (!(DATE_RANGE_PRESETS as readonly string[]).includes(preset)) throw new ReportError("BAD_FILTER", field.name)
  // Its day is handed over as the server's own.
  const [year, month, day] = zoneDay(now, zone).day.split("-").map(Number)
  const range = resolveDatePreset(preset as DateRangePreset, new Date(year, month - 1, day, 12))
  const local = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
  return [local(range.from), local(range.to)]
}

function condition(field: ReportField, { op, value }: ReportFilter, zone: string, now: Date): unknown {
  const parts = value.split(/[,;]/).map((part) => part.trim()).filter(Boolean)
  const bad = () => new ReportError("BAD_FILTER", field.name)
  if (op === "between" && parts.length !== 2) throw bad()

  if (field.type === "date") {
    const from = (day: string) => dayStart(field, dayOf(day), zone)
    const until = (day: string) => dayStart(field, dayAfter(dayOf(day)), zone)
    switch (op) {
      case "eq": return { gte: from(value), lt: until(value) }
      case "neq": return { not: { gte: from(value), lt: until(value) } }
      case "gt": return { gte: until(value) }
      case "gte": return { gte: from(value) }
      case "lt": return { lt: from(value) }
      case "lte": return { lt: until(value) }
      case "between": return { gte: from(parts[0]), lt: until(parts[1]) }
      case "date_range": {
        const [first, last] = presetDays(field, value, zone, now)
        return { gte: dayStart(field, first, zone), lt: dayStart(field, dayAfter(last), zone) }
      }
      default: throw bad()
    }
  }

  if (field.type === "number") {
    const number = (part: string) => {
      const parsed = Number(part.replace(/\s/g, "").replace(",", "."))
      if (!Number.isFinite(parsed)) throw bad()
      return parsed
    }
    switch (op) {
      case "eq": return { equals: number(value) }
      case "neq": return { not: number(value) }
      case "gt": case "gte": case "lt": case "lte": return { [op]: number(value) }
      case "in": return { in: parts.map(number) }
      case "between": return { gte: number(parts[0]), lte: number(parts[1]) }
      default: throw bad()
    }
  }

  if (field.exact && (op === "contains" || parts.some((part) => !field.values?.includes(part)))) throw bad()
  switch (op) {
    case "eq": return { equals: value }
    case "neq": return { not: value }
    case "contains": return containsInsensitive(value)
    case "in": return { in: parts }
    default: throw bad()
  }
}

function place(field: string, value: unknown): Where {
  const [relation, name] = field.split(".")
  return name ? { [relation]: { [name]: value } } : { [field]: value }
}

/** A source is written as the report shows it («Sayt») or as it is stored («website»): both find it. */
function codeCondition({ op, value }: ReportFilter, kept: (typed: string) => string[]): unknown {
  const codes = (op === "in" ? value.split(",") : [value]).map((part) => part.trim()).filter(Boolean).flatMap(kept)
  return op === "eq" || op === "in" ? { in: codes } : op === "neq" ? { notIn: codes } : null
}

/** A stage is named as the board shows it («Təklif») or as it is stored («PROPOSAL»): both find it. */
function stageCondition({ op, value }: ReportFilter): unknown {
  const named = (op === "in" ? value.split(/[,;]/) : [value]).map((part) => part.trim()).filter(Boolean)
  const stages = [...new Set(named.flatMap((stage) => [stage, ...stagesNamed(stage)]))]
  return op === "eq" || op === "in" ? { in: stages } : op === "neq" ? { notIn: stages } : null
}

const UNSHARED = new Set(["invoice", "bill", "quote", "contract"])

/** The report's records as this person's own list would show them; null — the list would show nothing. */
async function visibleRecords(reader: ReportReader, entity: string, where: Where): Promise<Where | null> {
  const { orgId, userId, role } = reader
  if (entity === "task") {
    const access = await buildTaskListWhere(orgId, userId, role, parseTaskListFilters(new URLSearchParams()))
    return access.blocked ? null : { AND: [where, access.where] }
  }
  if (entity === "call") {
    const channels = visibleChannelWhere(await hiddenChannelIdsFor({ ...reader, principalType: "session" }))
    return { AND: [where, accessibleCallWhere(role, userId), notDemoCall, ...(channels ? [channels] : [])] }
  }
  if (entity === "mtm_visit") {
    const actor = await resolveMtmRouteActor(prisma, { organizationId: orgId, userId, webRole: role, agentId: reader.agentId ?? undefined })
    return actor && { AND: [where, scopedVisitWhere(actor, orgId)] }
  }
  // A cashier's own receipts, as on «Növbə və çeklər».
  if (entity === "pos_sale") return isManagerOrAbove(role) ? where : { AND: [where, { cashierId: userId }] }
  // The lists of invoices, bills, quotes and contracts have no rules of their own beyond the section's right.
  if (UNSHARED.has(entity)) return where
  // Calls and notes carry no sharing rules: whoever does not lead reads their own.
  if (entity === "activity") return isManagerOrAbove(role) ? where : { AND: [where, { createdBy: userId }] }
  return await applyRecordFilter(orgId, userId, role, entity, where) as Where
}

async function refuseHidden(reader: ReportReader, definition: ReportDefinition) {
  const entity = REPORT_ENTITIES[definition.entity]
  const used = new Set([...definition.columns, ...definition.filters.map((filter) => filter.field), definition.groupBy, definition.sortBy].filter(Boolean))
  const permissions = new Map<string, Record<string, string>>()
  for (const name of used) {
    // The company's own fields are one block of a role's rights, as on the card.
    if (isOwnColumn(name)) {
      if (!isFieldVisible(await requireFieldPermissions(reader.orgId, reader.role, entity.entity), reader.role, "customFields")) throw new ReportError("FIELD_HIDDEN")
      continue
    }
    const [relation, related] = name.split(".")
    const owner = related ? entity.relations![relation].entity : entity.entity
    if (!permissions.has(owner)) permissions.set(owner, await requireFieldPermissions(reader.orgId, reader.role, owner))
    if (!isFieldVisible(permissions.get(owner)!, reader.role, related ?? name)) throw new ReportError("FIELD_HIDDEN", name)
  }
}

async function namesOf(orgId: string, model: string, name: string, ids: ReadonlyArray<unknown>): Promise<Map<unknown, string>> {
  const wanted = [...new Set(ids.filter(Boolean))]
  if (wanted.length === 0) return new Map()
  const rows: any[] = await (prisma as any)[model].findMany({ where: { organizationId: orgId, id: { in: wanted } }, select: { id: true, [name]: true } })
  return new Map(rows.map((row) => [row.id, row[name] ?? ""]))
}

export async function runReport(
  reader: ReportReader,
  definition: ReportDefinition,
  options: { limit: number; locale: Locale; now?: Date },
): Promise<ReportResult> {
  const { orgId, role } = reader
  const { limit, locale } = options
  const now = options.now ?? new Date()
  const entity = REPORT_ENTITIES[definition.entity]
  const organization: { settings: unknown } | null = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const zone = reportingZone(null, organizationTimezone(organization?.settings))

  const modules = role === "superadmin" ? null : await getOrgModuleContext(orgId)
  if (moduleAccessDenial(reader, modules, entity.scope, "read")) throw new ReportError("FORBIDDEN")
  await refuseHidden(reader, definition)

  const named = [...definition.columns, ...definition.filters.map((filter) => filter.field), definition.groupBy, definition.sortBy]
  const own = new Map<string, OwnReportField>(entity.own && named.some(isOwnColumn) ? (await loadOwnReportFields(orgId, entity.own)).map((field) => [field.name, field]) : [])
  const gone = named.find((name) => isOwnColumn(name) && !own.has(name))
  if (gone) throw new ReportError("UNKNOWN_FIELD", gone)
  const fieldOf = (name: string): ReportField => own.get(name) ?? reportField(definition.entity, name)!
  const columnOf = (name: string): ReportColumn => ({ key: name, type: fieldOf(name).type, ...(own.has(name) ? { label: own.get(name)!.own.fieldLabel } : {}) })
  const [words, codes] = await Promise.all([reportWords(locale), codeWords(locale)])
  const yesNo = { yes: words("v.yes"), no: words("v.no") }

  const chosen: Where = {
    organizationId: orgId,
    ...(entity.model === "task" ? { deletedAt: null } : {}),
    AND: [...(entity.base ? [entity.base] : []), ...definition.filters.map((filter) => {
      const mine = own.get(filter.field)
      if (mine) return ownCondition(mine, filter.op, filter.value, { day: (value) => { const day = dayOf(value); dayStart(mine, day, zone); return day }, days: (preset) => presetDays(mine, preset, zone, now) })
      return place(filter.field, (definition.entity === "deals" && filter.field === "stage" && stageCondition(filter)) || (fieldOf(filter.field).coded && codeCondition(filter, codes.kept)) || condition(fieldOf(filter.field), filter, zone, now))
    })],
  }
  const where = await visibleRecords(reader, entity.entity, chosen)
  const model = (prisma as any)[entity.model]

  const shown = (name: string, value: any): ReportCell => {
    if (value === null || value === undefined) return null
    const field = reportField(definition.entity, name)
    if (field?.type === "number") return typeof value === "number" ? value : decimalToNumber(value)
    if (value instanceof Date) return value
    if (field?.values?.includes(String(value))) return words(`v.${value}`)
    if (field?.coded) return codes.shown(String(value))
    return definition.entity === "deals" && name === "stage" ? shownStage(String(value), null, locale) : value
  }
  /** How many records there are when they have to be read one by one; more than that is refused, not cut. */
  const readable = async (name: string) => {
    if (await model.count({ where }) > OWN_ROWS_MAX) throw new ReportError("TOO_MANY", name)
  }

  if (!definition.groupBy) {
    const columns = definition.columns.map(columnOf)
    if (!where) return { columns, rows: [], total: 0, grouped: false, truncated: false }
    const select: Where = { id: true }
    for (const name of definition.columns) {
      if (own.has(name)) { select.customFields = true; continue }
      const [relation, related] = name.split(".")
      if (related) select[relation] = { select: { ...(select[relation]?.select ?? {}), [related]: true } }
      else select[name] = true
    }
    const sortedBy = own.get(definition.sortBy)
    const inOrder = async (field: OwnReportField): Promise<any[]> => {
      await readable(field.name)
      const all: Array<{ id: string; customFields: any }> = await model.findMany({ where, select: { id: true, customFields: true } })
      const ids = sortByValue(all.map((row) => ({ id: row.id, name: null, value: row.customFields?.[field.own.fieldName] })), field.own, definition.sortOrder, locale).slice(0, limit)
      return inOrderOf(ids, await model.findMany({ where: { AND: [where, { id: { in: ids } }] }, select }))
    }
    const [records, total]: [any[], number] = await Promise.all([
      sortedBy ? inOrder(sortedBy)
        : model.findMany({ where, select, orderBy: definition.sortBy ? [place(definition.sortBy, definition.sortOrder), { id: "asc" }] : [{ createdAt: "desc" }, { id: "asc" }], take: limit }),
      model.count({ where }),
    ])
    const people = new Map<string, Map<unknown, string>>()
    for (const name of definition.columns) if (fieldOf(name).person) people.set(name, await namesOf(orgId, "user", "name", records.map((record) => record[name])))
    const rows = records.map((record) => Object.fromEntries(definition.columns.map((name) => {
      if (own.has(name)) return [name, ownCell(own.get(name)!, record.customFields, yesNo)]
      const [relation, related] = name.split(".")
      if (related) return [name, shown(name, record[relation]?.[related])]
      return [name, people.has(name) ? people.get(name)!.get(record[name]) ?? null : shown(name, record[name])]
    })))
    return { columns, rows, total, grouped: false, truncated: total > rows.length }
  }

  // ── Groups ──
  const by = fieldOf(definition.groupBy)
  const groupedBy = own.get(definition.groupBy)
  const relation = !groupedBy && definition.groupBy.includes(".") ? entity.relations![definition.groupBy.split(".")[0]] : null
  const totals = definition.columns.map(fieldOf).filter((field) => field.total)
  // Manats and dollars are never one sum: a group of deals is a group per currency.
  const apart = Boolean(entity.hasCurrency) && totals.some((field) => field.money) && definition.groupBy !== "currency"
  if (apart) {
    const permissions = await requireFieldPermissions(orgId, role, entity.entity)
    if (!isFieldVisible(permissions, role, "currency")) throw new ReportError("FIELD_HIDDEN", "currency")
  }
  const columns: ReportColumn[] = [
    { ...columnOf(definition.groupBy), type: "string" },
    ...(apart ? [{ key: "currency", type: "string" as const }] : []),
    { key: COUNT_COLUMN, type: "number" },
    ...totals.map((field) => columnOf(field.name)),
  ]
  if (!where) return { columns, rows: [], total: 0, grouped: true, truncated: false }

  const key = relation?.key ?? definition.groupBy
  const _sum = Object.fromEntries(totals.map((field) => [field.name, true]))
  const wantsTotals = totals.length > 0
  /** A value of the company's own field is inside JSON: the records are read and each is a group of one. */
  const oneByOne = async (): Promise<any[]> => {
    await readable(groupedBy?.name ?? totals.find((field) => own.has(field.name))!.name)
    const plain = totals.filter((field) => !own.has(field.name))
    const records: any[] = await model.findMany({ where, select: { id: true, customFields: true, ...(groupedBy ? {} : { [key]: true }), ...(apart ? { currency: true } : {}), ...Object.fromEntries(plain.map((field) => [field.name, true])) } })
    return records.flatMap((record) => {
      const value = (field: ReportField) => (own.has(field.name) ? ownCell(own.get(field.name)!, record.customFields, yesNo) : record[field.name])
      const sums = Object.fromEntries(totals.map((field) => [field.name, value(field) ?? null]))
      const counts = Object.fromEntries(totals.map((field) => [field.name, Number(sums[field.name] !== null)]))
      // A record of several choices stands in the group of each.
      return (groupedBy ? ownGroups(groupedBy, record.customFields, yesNo) : [record[key]])
        .map((group) => ({ [key]: group, currency: record.currency, _count: { _all: 1, ...counts }, _sum: sums }))
    })
  }
  const [groups, total]: [any[], number] = await Promise.all([
    groupedBy || totals.some((field) => own.has(field.name)) ? oneByOne()
    // Sums and the number of values behind them, for averages too: months and merged stages are put together below.
      : model.groupBy({ by: [key, ...(apart ? ["currency"] : [])], where, _count: { _all: true, ...(wantsTotals ? _sum : {}) }, ...(wantsTotals ? { _sum } : {}) }),
    model.count({ where }),
  ])
  const names = relation ? await namesOf(orgId, relation.model, definition.groupBy.split(".")[1], groups.map((group) => group[key]))
    : by.person ? await namesOf(orgId, "user", "name", groups.map((group) => group[key])) : null
  // A date is grouped by its month.
  const label = (value: any): string | null => {
    if (names) return names.get(value) || null
    if (value instanceof Date) return (by.moment ? zoneDay(value, zone).day : value.toISOString()).slice(0, 7)
    const cell = groupedBy ? value : shown(definition.groupBy, value)
    return cell === null || cell === "" ? null : String(cell)
  }
  const merged = new Map<string, { row: Record<string, ReportCell>; sums: Record<string, number>; counts: Record<string, number> }>()
  for (const group of groups) {
    const name = label(group[key])
    const id = JSON.stringify([name, apart ? group.currency : null])
    const into = merged.get(id) ?? { row: { [definition.groupBy]: name, ...(apart ? { currency: group.currency } : {}), [COUNT_COLUMN]: 0 }, sums: {}, counts: {} }
    into.row[COUNT_COLUMN] = Number(into.row[COUNT_COLUMN]) + group._count._all
    for (const field of totals) {
      into.sums[field.name] = (into.sums[field.name] ?? 0) + decimalToNumber(group._sum[field.name])
      into.counts[field.name] = (into.counts[field.name] ?? 0) + group._count[field.name]
    }
    merged.set(id, into)
  }
  const rows = [...merged.values()].map(({ row, sums, counts }) => {
    for (const field of totals) {
      const value = field.total === "avg" ? (counts[field.name] ? sums[field.name] / counts[field.name] : null) : sums[field.name]
      row[field.name] = value === null ? null : Math.round(value * 100) / 100
    }
    return row
  })
  // Months in their order, everything else the biggest first — unless the report says how.
  const sortKey = columns.some((column) => column.key === definition.sortBy) ? definition.sortBy : by.type === "date" ? definition.groupBy : COUNT_COLUMN
  const up = definition.sortBy === sortKey ? definition.sortOrder === "asc" : by.type === "date"
  rows.sort((a, b) => {
    const [left, right] = [a[sortKey], b[sortKey]]
    if (left === null || right === null) return Number(left === null) - Number(right === null)
    const order = typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right), "az")
    return up ? order : -order
  })
  return { columns, rows: rows.slice(0, limit), total, grouped: true, truncated: rows.length > limit }
}
