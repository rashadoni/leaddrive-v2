/**
 * Sorting a list by one of the organisation's own fields (owner 2026-12-13, «Свои поля у
 * компаний»). The value lives inside a JSON column, which Prisma cannot order by, so the
 * server reads the ids and that one column of every record the filters match, orders them
 * here and hands the page back by id. Above `OWN_SORT_ROWS_MAX` records it declines
 * (`null`): the list keeps its usual order and says so, rather than sort a part of itself.
 *
 * Order: numbers as numbers, days as days, a choice in the order of the field's options,
 * «yes» after «no», text by the reader's alphabet. Records without a value come last in
 * both directions — they answer neither «most» nor «least».
 *
 * Pure but for the read it is given.
 */
import { isEmptyOwnValue, normalizeOwnValue, type OwnFieldDef } from "@/lib/custom-fields/own-fields"

export const OWN_SORT_ROWS_MAX = 20_000

export type SortDirection = "asc" | "desc"

/** `own:<field>:asc` — the `sort` of a list ordered by an own field. Field names carry no colon. */
export function ownSortKey(fieldName: string, direction: SortDirection): string {
  return `own:${fieldName}:${direction}`
}

export function parseOwnSort(sort: string): { field: string; direction: SortDirection } | null {
  const match = /^own:([^:]+):(asc|desc)$/.exec(sort)
  return match ? { field: match[1], direction: match[2] as SortDirection } : null
}

type SortDef = Pick<OwnFieldDef, "fieldType" | "options">

function rank(def: SortDef, value: unknown): number | string | null {
  if (def.fieldType === "boolean") return typeof value === "boolean" ? Number(value) : null
  if (isEmptyOwnValue(value)) return null
  if (def.fieldType === "number") return typeof value === "number" ? value : null
  if (def.fieldType === "multiselect") {
    // By the options it holds, in the field's order: «A» before «A, B» before «B».
    const held = normalizeOwnValue(def, value)
    if (!Array.isArray(held)) return null
    return held.map((item) => {
      const at = def.options.indexOf(item)
      return String(at < 0 ? def.options.length : at).padStart(4, "0")
    }).join(".")
  }
  if (def.fieldType === "select") {
    const at = def.options.indexOf(String(normalizeOwnValue(def, value) ?? ""))
    // A value whose option was removed since: after the options that exist.
    return at < 0 ? def.options.length : at
  }
  return String(value)
}

export interface SortRow { id: string; name: string | null; value: unknown }

export function sortByValue(rows: readonly SortRow[], def: SortDef, direction: SortDirection, locale: string): string[] {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" })
  const sign = direction === "asc" ? 1 : -1
  const keyed = rows.map((row) => ({
    id: row.id,
    name: row.name ?? "",
    key: rank(def, row.value),
  }))
  keyed.sort((a, b) => {
    if (a.key === null || b.key === null) {
      if (a.key !== b.key) return a.key === null ? 1 : -1
    } else {
      const order = typeof a.key === "number" && typeof b.key === "number"
        ? a.key - b.key
        : collator.compare(String(a.key), String(b.key))
      if (order !== 0) return order * sign
    }
    // Equal values keep one order on every page.
    return collator.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  })
  return keyed.map((row) => row.id)
}

/** The value of an own field on a record as read for sorting. */
export const ownSortValue = (customFields: unknown, field: string): unknown =>
  customFields && typeof customFields === "object" ? (customFields as Record<string, unknown>)[field] : undefined

/**
 * The ids of one page of the list in the order of a value; `null` — too many records to sort.
 * Also for a text column where a form leaves "" and an import null: Postgres would put one
 * of them first, and the reader sees two kinds of «nothing».
 */
export async function valueSortedPage(input: {
  read: (take: number) => Promise<SortRow[]>
  def: SortDef
  direction: SortDirection
  locale: string
  skip: number
  take: number
}): Promise<string[] | null> {
  const rows = await input.read(OWN_SORT_ROWS_MAX + 1)
  if (rows.length > OWN_SORT_ROWS_MAX) return null
  return sortByValue(rows, input.def, input.direction, input.locale).slice(input.skip, input.skip + input.take)
}

/** Rows read by id come back in any order: put them in the page's. */
export function inOrderOf<T extends { id: string }>(ids: readonly string[], rows: readonly T[]): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}
