/**
 * The company's own fields in the report builder. A report names one as `own:<fieldName>`, the way the lists do; what
 * it is — its label, type and choices — is read when the report runs, so a field renamed or removed since is never stale.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { loadOwnFields } from "@/lib/custom-fields/own-fields-store"
import { normalizeOwnValue, type OwnFieldDef, type OwnFieldEntity } from "@/lib/custom-fields/own-fields"
import { OWN_PREFIX, ReportError, type ReportField, type ReportFieldType } from "./fields"

export interface OwnReportField extends ReportField { own: OwnFieldDef }

const TYPES: Record<string, ReportFieldType> = { number: "number", date: "date" }
export const ownReportField = (def: OwnFieldDef): OwnReportField => ({
  name: `${OWN_PREFIX}${def.fieldName}`, tKey: "", type: TYPES[def.fieldType] ?? "string", own: def,
  ...(def.fieldType === "number" ? { total: "sum" as const } : {}),
})

export async function loadOwnReportFields(orgId: string, entity: OwnFieldEntity): Promise<OwnReportField[]> {
  return (await loadOwnFields(prisma, orgId, entity)).map(ownReportField)
}

type Where = Record<string, unknown>
const at = (field: OwnReportField, condition: Where): Where => ({ customFields: { path: [field.own.fieldName], ...condition } })

/** The records an own field matches. `day` reads a typed day; `days` — the first and last day of a named period. */
export function ownCondition(field: OwnReportField, op: string, value: string, read: { day(value: string): string; days(preset: string): [string, string] }): Where {
  const bad = () => new ReportError("BAD_FILTER", field.name)
  const parts = value.split(/[,;]/).map((part) => part.trim()).filter(Boolean)
  if (op === "between" && parts.length !== 2) throw bad()
  const type = field.own.fieldType
  // A record without a value is not «equal» to anything, so «not equal» holds for it.
  const not = (where: Where): Where => ({ OR: [at(field, { equals: Prisma.AnyNull }), { NOT: where }] })

  if (type === "number" || type === "date") {
    const single = (part: string): string | number => {
      if (type === "date") return read.day(part)
      const number = Number(part.replace(/\s/g, "").replace(",", "."))
      if (!Number.isFinite(number)) throw bad()
      return number
    }
    switch (op) {
      case "eq": return at(field, { equals: single(value) })
      case "neq": return not(at(field, { equals: single(value) }))
      case "gt": case "gte": case "lt": case "lte": return at(field, { [op]: single(value) })
      case "in": return { OR: parts.map((part) => at(field, { equals: single(part) })) }
      case "between": return { AND: [at(field, { gte: single(parts[0]) }), at(field, { lte: single(parts[1]) })] }
      case "date_range": {
        if (type !== "date") throw bad()
        const [from, to] = read.days(value)
        return { AND: [at(field, { gte: from }), at(field, { lte: to })] }
      }
      default: throw bad()
    }
  }
  if (type === "boolean") {
    if (value !== "true" && value !== "false") throw bad()
    const yes = at(field, { equals: true })
    if (op !== "eq" && op !== "neq") throw bad()
    // «No» is also a box nobody has ticked.
    return (value === "true") === (op === "eq") ? yes : not(yes)
  }
  // A list holds the value among others, or alone as text, saved while the field was one choice.
  const holds = (part: string): Where => ({ OR: [at(field, { array_contains: [part] }), at(field, { equals: part })] })
  // Said without negating the whole: a negated «array contains» holds for arrays alone, and would lose «Gəncə» kept as text.
  const lacks = (part: string): Where => ({ OR: [
    at(field, { equals: Prisma.AnyNull }),
    { AND: [{ NOT: at(field, { equals: part }) }, { OR: [at(field, { string_contains: "" }), { NOT: at(field, { array_contains: [part] }) }] }] },
  ] })
  switch (op) {
    case "eq": return holds(value)
    case "neq": return lacks(value)
    case "in": return { OR: parts.map(holds) }
    case "contains": return at(field, { string_contains: value, mode: "insensitive" })
    default: throw bad()
  }
}

/** A value as a cell: a day as a date, several choices as one line, yes and no in the reader's words. */
export function ownCell(field: OwnReportField, customFields: unknown, words: { yes: string; no: string }): string | number | Date | null {
  const stored = customFields && typeof customFields === "object" ? (customFields as Record<string, unknown>)[field.own.fieldName] : null
  const value = normalizeOwnValue(field.own, stored)
  if (field.own.fieldType === "boolean") return value === true ? words.yes : words.no
  if (value === null || value === "") return null
  if (Array.isArray(value)) return value.length > 0 ? value.join(", ") : null
  if (field.own.fieldType === "date") {
    const day = new Date(`${String(value).slice(0, 10)}T00:00:00Z`)
    return Number.isNaN(day.getTime()) ? null : day
  }
  return typeof value === "boolean" ? null : value
}

/** The groups a record stands in: one for each choice it holds. */
export function ownGroups(field: OwnReportField, customFields: unknown, words: { yes: string; no: string }): Array<string | number | Date | null> {
  if (field.own.fieldType === "multiselect") {
    const stored = customFields && typeof customFields === "object" ? (customFields as Record<string, unknown>)[field.own.fieldName] : null
    const value = normalizeOwnValue(field.own, stored)
    return Array.isArray(value) && value.length > 0 ? [...new Set(value)] : [null]
  }
  return [ownCell(field, customFields, words)]
}
