/**
 * Filters by column and grouping of the deals list (owner 2026-12-07, mock «Шаги этапа и
 * группировка», «Давай»; Dynamics groups and filters a view by any column).
 *
 * A filter belongs to a column of the list (src/lib/list-columns.ts) and reads as that
 * column does:
 *   - a choice (stage, owner, company, an own «list» or «yes/no» field): `{ values }`,
 *     `""` among them meaning «not set»;
 *   - an amount or a date (sum, probability, the dates, own numbers and dates):
 *     `{ min, max }`, both ends included, dates as calendar days `YYYY-MM-DD`;
 *   - text (own text fields): `{ contains }`;
 *   - any column: `{ empty: true }` — not set.
 * Filters and the grouping are counted by the server over every deal, never over the
 * page a browser happens to hold.
 *
 * Pure: no React, no database. The Prisma `where` is built here so that the list, its
 * groups and the values a column offers all read one rule.
 */
import type { OwnFieldDef } from "@/lib/custom-fields/own-fields"
import { isOwnColumn, ownColumnField } from "@/lib/list-columns"

export type ColumnFilter =
  | { values: string[] }
  | { min?: string; max?: string }
  | { contains: string }
  | { empty: true }

export type ColumnFilterKind = "values" | "number" | "date" | "text"

const STANDARD_KIND: Record<string, ColumnFilterKind> = {
  stage: "values",
  owner: "values",
  company: "values",
  value: "number",
  probability: "number",
  expectedClose: "date",
  createdAt: "date",
  stageChangedAt: "date",
}

/** What a column of the deals list is filtered by; null — not filterable. */
export function columnFilterKind(columnId: string, ownFields: readonly Pick<OwnFieldDef, "fieldName" | "fieldType">[]): ColumnFilterKind | null {
  const own = ownColumnField(columnId)
  if (own === null) return STANDARD_KIND[columnId] ?? null
  const def = ownFields.find((field) => field.fieldName === own)
  if (!def) return null
  switch (def.fieldType) {
    case "select": case "boolean": return "values"
    case "number": return "number"
    case "date": return "date"
    case "text": case "textarea": case "email": case "phone": case "url": return "text"
    default: return null
  }
}

/** Columns a deal list can be grouped by: choices only, and the close date by month. */
export function groupableColumn(columnId: string, ownFields: readonly Pick<OwnFieldDef, "fieldName" | "fieldType">[]): boolean {
  if (columnId === "expectedClose") return true
  return columnFilterKind(columnId, ownFields) === "values"
}

/** The deal field a column reads, for the role's field permissions. */
export function columnPermissionField(columnId: string): string | null {
  if (isOwnColumn(columnId)) return "customFields"
  switch (columnId) {
    case "stage": return null
    case "owner": return "assignedTo"
    case "company": return "companyId"
    case "value": return "valueAmount"
    default: return columnId
  }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const NUMBER = /^-?\d+(\.\d+)?$/
export const COLUMN_FILTER_VALUES_MAX = 100
const TEXT_MAX = 100

/** Filters as stored or sent: anything malformed is dropped, never half-applied. */
export function readColumnFilters(raw: unknown): Record<string, ColumnFilter> {
  let value = raw
  if (typeof value === "string") {
    try { value = JSON.parse(value) } catch { return {} }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const filters: Record<string, ColumnFilter> = {}
  for (const [column, item] of Object.entries(value as Record<string, unknown>).slice(0, 30)) {
    if (!column || column.length > 250 || !item || typeof item !== "object") continue
    const f = item as Record<string, unknown>
    if (f.empty === true) { filters[column] = { empty: true }; continue }
    if (Array.isArray(f.values)) {
      const values = [...new Set(f.values.filter((v): v is string => typeof v === "string" && v.length <= 250))].slice(0, COLUMN_FILTER_VALUES_MAX)
      if (values.length > 0) filters[column] = { values }
      continue
    }
    if (typeof f.contains === "string") {
      const contains = f.contains.trim().slice(0, TEXT_MAX)
      if (contains) filters[column] = { contains }
      continue
    }
    const min = typeof f.min === "string" && (DAY.test(f.min) || NUMBER.test(f.min)) ? f.min : undefined
    const max = typeof f.max === "string" && (DAY.test(f.max) || NUMBER.test(f.max)) ? f.max : undefined
    if (min !== undefined || max !== undefined) filters[column] = { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) }
  }
  return filters
}

/** The day after a calendar day, as the exclusive end of a date range. */
function nextDay(day: string): Date {
  const date = new Date(`${day}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + 1)
  return date
}

type Where = Record<string, unknown>

/** Standard column → the deal's own field. */
const STANDARD_FIELD: Record<string, string> = {
  stage: "stage", owner: "assignedTo", company: "companyId",
  value: "valueAmount", probability: "probability",
  expectedClose: "expectedClose", createdAt: "createdAt", stageChangedAt: "stageChangedAt",
}

function standardWhere(column: string, kind: ColumnFilterKind, filter: ColumnFilter): Where | null {
  const field = STANDARD_FIELD[column]
  if (!field) return null
  if ("empty" in filter) {
    // A stage, a sum, a probability and the moment of creation are always there.
    return ["assignedTo", "companyId", "expectedClose", "stageChangedAt"].includes(field) ? { [field]: null } : null
  }
  if ("values" in filter) {
    if (kind !== "values") return null
    const set = filter.values.filter((value) => value !== "")
    const parts: Where[] = []
    if (set.length > 0) parts.push({ [field]: { in: set } })
    if (filter.values.includes("") && field !== "stage") parts.push({ [field]: null })
    return parts.length === 0 ? null : parts.length === 1 ? parts[0] : { OR: parts }
  }
  if ("min" in filter || "max" in filter) {
    if (kind === "number") {
      const range: Where = {}
      if (filter.min !== undefined && NUMBER.test(filter.min)) range.gte = Number(filter.min)
      if (filter.max !== undefined && NUMBER.test(filter.max)) range.lte = Number(filter.max)
      return Object.keys(range).length ? { [field]: range } : null
    }
    if (kind === "date") {
      const range: Where = {}
      if (filter.min !== undefined && DAY.test(filter.min)) range.gte = new Date(`${filter.min}T00:00:00.000Z`)
      if (filter.max !== undefined && DAY.test(filter.max)) range.lt = nextDay(filter.max)
      return Object.keys(range).length ? { [field]: range } : null
    }
  }
  return null
}

/**
 * An own field «not set»: the key is missing, null, or an empty text (a «yes/no» field:
 * anything but yes). `anyNull` is Prisma's `Prisma.AnyNull`, passed in so this module
 * stays out of the browser's bundle of `@prisma/client`.
 */
function ownEmpty(name: string, fieldType: string, anyNull: unknown): Where {
  const path = [name]
  const parts: Where[] = [{ customFields: { path, equals: anyNull } }]
  if (fieldType === "boolean") parts.push({ customFields: { path, equals: false } })
  else parts.push({ customFields: { path, equals: "" } })
  return { OR: parts }
}

function ownWhere(name: string, def: Pick<OwnFieldDef, "fieldType">, kind: ColumnFilterKind, filter: ColumnFilter, anyNull: unknown): Where | null {
  const path = [name]
  if ("empty" in filter) return ownEmpty(name, def.fieldType, anyNull)
  if ("values" in filter) {
    if (kind !== "values") return null
    const parts: Where[] = []
    for (const value of filter.values) {
      if (value === "") parts.push(ownEmpty(name, def.fieldType, anyNull))
      else if (def.fieldType === "boolean") parts.push({ customFields: { path, equals: value === "true" } })
      else parts.push({ customFields: { path, equals: value } })
    }
    return parts.length === 0 ? null : parts.length === 1 ? parts[0] : { OR: parts }
  }
  if ("contains" in filter) {
    return kind === "text" ? { customFields: { path, string_contains: filter.contains, mode: "insensitive" } } : null
  }
  const range: Where = {}
  if (kind === "number") {
    if (filter.min !== undefined && NUMBER.test(filter.min)) range.gte = Number(filter.min)
    if (filter.max !== undefined && NUMBER.test(filter.max)) range.lte = Number(filter.max)
  } else if (kind === "date") {
    // Own dates are stored as `YYYY-MM-DD` text; such text sorts as the days do.
    if (filter.min !== undefined && DAY.test(filter.min)) range.gte = filter.min
    if (filter.max !== undefined && DAY.test(filter.max)) range.lte = filter.max
  } else return null
  if (Object.keys(range).length === 0) return null
  return { AND: Object.entries(range).map(([op, value]) => ({ customFields: { path, [op]: value } })) }
}

/**
 * The `where` parts the filters add — one per filter that applies. A filter on a column
 * the role cannot see (`visible`) or that does not exist any more is left out: it would
 * otherwise tell the person what the hidden column holds.
 */
export function columnFiltersWhere(
  filters: Record<string, ColumnFilter>,
  ownFields: readonly Pick<OwnFieldDef, "fieldName" | "fieldType">[],
  visible: (field: string) => boolean,
  anyNull: unknown,
): Where[] {
  const parts: Where[] = []
  for (const [column, filter] of Object.entries(filters)) {
    const kind = columnFilterKind(column, ownFields)
    if (!kind) continue
    const permission = columnPermissionField(column)
    if (permission && !visible(permission)) continue
    const own = ownColumnField(column)
    const where = own === null
      ? standardWhere(column, kind, filter)
      : ownWhere(own, ownFields.find((field) => field.fieldName === own)!, kind, filter, anyNull)
    if (where) parts.push(where)
  }
  return parts
}

/** A calendar month `YYYY-MM` of a moment, by UTC as every date of a deal is stored; "" for none. */
export function monthKey(value: Date | string | null | undefined): string {
  if (!value) return ""
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 7)
}

/** A group as a filter on its column: the rows of one group are the list with this filter added. */
export function groupFilter(column: string, key: string): ColumnFilter {
  if (key === "") return { empty: true }
  if (column === "expectedClose") {
    const [year, month] = key.split("-").map(Number)
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
    return { min: `${key}-01`, max: `${key}-${String(last).padStart(2, "0")}` }
  }
  return { values: [key] }
}

/** The value a deal row holds for an own «list» or «yes/no» field, as a group key. */
export function ownGroupKey(value: unknown): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "boolean") return value ? "true" : ""
  if (typeof value === "string") return value.trim()
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  return ""
}
