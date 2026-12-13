/**
 * What a table of a list asks its server for — filters by column, grouping, one group's
 * records, an order by a value — read from the request the same way for every list
 * (companies and contacts, 2026-12-13, docs/module-plans/own-fields.md). The route keeps
 * what is its own: the search, the tabs, record rules and the orders the database can do.
 *
 * Field permissions decide here too: a filter, a group or an order by a column the role
 * cannot see would tell what the column hides.
 */
import { Prisma } from "@prisma/client"
import type { OwnFieldDef, OwnFieldEntity } from "@/lib/custom-fields/own-fields"
import { loadOwnFields } from "@/lib/custom-fields/own-fields-store"
import { filtersWhere, groupAsFilter, groupableBy, permissionFieldOf, readColumnFilters, type ListColumnSpecs } from "@/lib/list-filters"
import { ownSortValue, parseOwnSort, valueSortedPage, type SortDirection } from "@/lib/list-own-sort"

export interface ValueSort {
  def: Pick<OwnFieldDef, "fieldType" | "options">
  direction: SortDirection
  /** The table's column to read: a text column, or the JSON of own fields. */
  column: string
  ownField: string | null
}

export interface ListQuery {
  sortKey: string
  groupBy: string
  ownDefs: OwnFieldDef[]
  /** The filters by column and the group asked for — every one must hold. */
  where: Record<string, unknown>[]
  /** An order Postgres cannot give (src/lib/list-own-sort.ts); null — the route's own order. */
  valueSort: ValueSort | null
  locale: string
}

/** `null` — asked to group by a column that cannot, or may not, group this list. */
export async function readListQuery(input: {
  params: URLSearchParams
  db: Parameters<typeof loadOwnFields>[0]
  orgId: string
  entity: OwnFieldEntity
  specs: ListColumnSpecs
  visible: (field: string) => boolean
  /** Text columns where a form leaves "" and an import null: `<column>_asc|_desc` is sorted by value. */
  textSorts: readonly string[]
  locale: string
}): Promise<ListQuery | null> {
  const { params, specs, visible, locale } = input
  const sortKey = params.get("sort") || ""
  const ownSort = parseOwnSort(sortKey)
  const columnFilters = readColumnFilters(params.get("cf"))
  const groupBy = params.get("groupBy") || ""
  const inGroup = params.get("inGroup") || ""
  const ownDefs = ownSort || groupBy || inGroup || Object.keys(columnFilters).length > 0
    ? await loadOwnFields(input.db, input.orgId, input.entity)
    : []
  const mayGroupBy = (column: string) => {
    const permission = permissionFieldOf(specs, column)
    return groupableBy(specs, column, ownDefs) && (!permission || visible(permission))
  }
  if ((groupBy && !mayGroupBy(groupBy)) || (inGroup && !mayGroupBy(inGroup))) return null

  const where = [
    ...filtersWhere(specs, columnFilters, ownDefs, visible, Prisma.AnyNull),
    ...(inGroup
      ? filtersWhere(specs, { [inGroup]: groupAsFilter(specs, inGroup, params.get("groupKey") ?? "") }, ownDefs, visible, Prisma.AnyNull)
      : []),
  ]

  const ownDef = ownSort && visible("customFields") ? ownDefs.find((def) => def.fieldName === ownSort.field) : undefined
  const text = /^(.+)_(asc|desc)$/.exec(sortKey)
  const valueSort: ValueSort | null = ownSort && ownDef
    ? { def: ownDef, direction: ownSort.direction, column: "customFields", ownField: ownDef.fieldName }
    : text && input.textSorts.includes(text[1]) && visible(text[1])
      ? { def: { fieldType: "text", options: [] }, direction: text[2] as SortDirection, column: text[1], ownField: null }
      : null
  return { sortKey, groupBy, ownDefs, where, valueSort, locale }
}

/**
 * The ids of the asked page in the order of a value; null — more records match than are
 * sorted. `read` gives id, the record's name and the sort's column.
 */
export function pageByValue(query: ListQuery, sort: ValueSort, page: {
  read: (select: Record<string, true>, take: number) => Promise<Record<string, unknown>[]>
  nameField: string
  skip: number
  take: number
}): Promise<string[] | null> {
  return valueSortedPage({
    read: async (take) => (await page.read({ id: true, [page.nameField]: true, [sort.column]: true }, take)).map((row) => ({
      id: String(row.id),
      name: (row[page.nameField] as string | null) ?? null,
      value: sort.ownField === null ? row[sort.column] : ownSortValue(row.customFields, sort.ownField),
    })),
    def: sort.def, direction: sort.direction, locale: query.locale, skip: page.skip, take: page.take,
  })
}
