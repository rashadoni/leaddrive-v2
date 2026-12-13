"use client"

/**
 * The table of a list screen — what it shows and how it is narrowed: columns, filters by
 * column, grouping, and which of them differ from the applied saved view. First used by
 * companies (owner 2026-12-13, «Свои поля у компаний» — «Давай»); the deals page keeps its
 * own older copy of the same behaviour, with sums and stages in it.
 *
 * The page keeps what is its own — search, tabs, sort, paging — and hands it in as
 * `baseQuery`; the hook answers with `query`, the same plus the filters, which every read
 * of the list must use. Filters, groups and the values a column offers are counted by the
 * server over every record (src/lib/list-filters.ts), never over the loaded page.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  filterKindOf,
  groupableBy,
  readColumnFilters,
  type ColumnFilter,
  type ColumnFilterKind,
  type ListColumnSpecs,
} from "@/lib/list-filters"
import {
  isOwnColumn, ownColumnField, ownColumnId, readColumns, sameColumns, visibleColumns, type ListColumnCatalog,
} from "@/lib/list-columns"
import { NO_OWN_FIELDS, readOwnFieldsAccess, type OwnFieldsAccess } from "@/components/custom-fields/own-fields-panel"
import type { OwnFieldDef } from "@/lib/custom-fields/own-fields"
import type { GroupRow } from "@/components/deals/list-filters"

export interface ListTableRow {
  id: string
  customFields?: Record<string, unknown> | null
}

interface Config {
  /** The table is on screen; while it is not, its filters and grouping narrow nothing. */
  active: boolean
  /** The list API: `/api/v1/companies`. Its own fields are read from `<api>/own-fields`. */
  api: string
  /** The key of the rows in the list's answer: `companies`. */
  rowsKey: string
  specs: ListColumnSpecs
  standard: readonly string[]
  /** What is shown while nobody chose, given the names of the organisation's own fields. */
  defaults: (ownFields: readonly string[]) => readonly string[]
  /** Everything of the list's query but the filters by column, without paging. */
  baseQuery: string
  headers: () => Record<string, string>
  pageSize: number
}

const filtersKey = (filters: Record<string, ColumnFilter>) =>
  JSON.stringify(Object.keys(filters).sort().map((column) => [column, filters[column]]))

export interface GroupRowsState<Row> { rows: Row[]; total: number; loading: boolean }

export function useListTable<Row extends ListTableRow>({
  active, api, rowsKey, specs, standard, defaults, baseQuery, headers, pageSize,
}: Config) {
  // ── The organisation's own fields, as this person may see them ──
  const [ownAccess, setOwnAccess] = useState<OwnFieldsAccess>(NO_OWN_FIELDS)
  const reloadOwnFields = useCallback(async () => {
    try {
      const res = await fetch(`${api}/own-fields`, { headers: headers() })
      if (res.ok) setOwnAccess(readOwnFieldsAccess(await res.json()))
    } catch { /* the list works without own-field columns */ }
  }, [api, headers])
  useEffect(() => { void reloadOwnFields() }, [reloadOwnFields])

  // ── The choice, and what the applied view holds (null / {} / "" — the list's own default) ──
  const [columns, setColumns] = useState<string[] | null>(null)
  const [savedColumns, setSavedColumns] = useState<string[] | null>(null)
  const [columnFilters, setColumnFilters] = useState<Record<string, ColumnFilter>>({})
  const [savedFilters, setSavedFilters] = useState<Record<string, ColumnFilter>>({})
  /** Names of chosen values whose key is not the name — for the chips. */
  const [filterLabels, setFilterLabels] = useState<Record<string, Record<string, string>>>({})
  const [groupBy, setGroupBy] = useState("")
  const [savedGroupBy, setSavedGroupBy] = useState("")

  const catalog = useMemo<ListColumnCatalog>(() => {
    const ownFields = ownAccess.fields.map((field) => field.fieldName)
    return { standard, defaults: defaults(ownFields), ownFields }
  }, [ownAccess.fields, standard, defaults])
  const shownColumns = useMemo(() => visibleColumns(catalog, columns), [catalog, columns])

  const columnsChanged = !sameColumns(columns ?? catalog.defaults, savedColumns ?? catalog.defaults)
  const filtersChanged = filtersKey(columnFilters) !== filtersKey(savedFilters)
  const groupingChanged = groupBy !== savedGroupBy
  /** What «Сохранить в этот вид» writes: only what changed, so the rest of the view stays. */
  const pending = useMemo<Record<string, unknown> | null>(
    () => (columnsChanged || filtersChanged || groupingChanged
      ? {
          ...(columnsChanged ? { columns: columns ?? [...catalog.defaults] } : {}),
          ...(filtersChanged ? { columnFilters } : {}),
          ...(groupingChanged ? { groupBy } : {}),
        }
      : null),
    [columnsChanged, columns, catalog.defaults, filtersChanged, columnFilters, groupingChanged, groupBy],
  )
  /** The table's part of a view's `filters` becomes what changes are counted from; `apply` — and what is shown. */
  const readView = useCallback((filters: Record<string, unknown>, apply: boolean) => {
    const next = {
      columns: readColumns(filters.columns),
      filters: readColumnFilters(filters.columnFilters),
      groupBy: typeof filters.groupBy === "string" ? filters.groupBy : "",
    }
    setSavedColumns(next.columns)
    setSavedFilters(next.filters)
    setSavedGroupBy(next.groupBy)
    if (apply) {
      setColumns(next.columns)
      setColumnFilters(next.filters)
      setGroupBy(next.groupBy)
    }
  }, [])
  const revert = () => { setColumns(savedColumns); setColumnFilters(savedFilters); setGroupBy(savedGroupBy) }

  const ownFieldOf = useCallback((column: string): OwnFieldDef | null => {
    const name = ownColumnField(column)
    return name === null ? null : ownAccess.fields.find((field) => field.fieldName === name) ?? null
  }, [ownAccess.fields])
  const filterKind = (column: string): ColumnFilterKind | null => filterKindOf(specs, column, ownAccess.fields)
  const groupable = useMemo(
    () => [...standard, ...ownAccess.fields.map((field) => ownColumnId(field.fieldName))].filter((column) => groupableBy(specs, column, ownAccess.fields)),
    [standard, ownAccess.fields, specs],
  )
  /** «Not set» is offered where it can be: an own field always, a standard column when it may be empty. */
  const mayBeEmpty = (column: string) => isOwnColumn(column) || specs[column]?.nullable === true

  const setColumnFilter = (column: string, filter: ColumnFilter | null, labels?: Record<string, string>) => {
    setColumnFilters((before) => {
      const next = { ...before }
      if (filter) next[column] = filter
      else delete next[column]
      return next
    })
    if (labels) setFilterLabels((before) => ({ ...before, [column]: { ...(before[column] ?? {}), ...labels } }))
  }

  // ── Reads ──
  const withFilters = useCallback((filters: Record<string, ColumnFilter>) => {
    const q = new URLSearchParams(baseQuery)
    if (Object.keys(filters).length > 0) q.set("cf", JSON.stringify(filters))
    return q
  }, [baseQuery])
  const query = useMemo(() => (active ? withFilters(columnFilters).toString() : baseQuery), [active, withFilters, columnFilters, baseQuery])

  // Grouping by an own field that is gone, or not read yet, is no grouping.
  const grouped = active && groupBy !== "" && (!isOwnColumn(groupBy) || groupable.includes(groupBy))
  // The groups remember the column they were read for: between choosing another column and
  // its answer the old groups must not be drawn as the new column's.
  const [groupsState, setGroupsState] = useState<{ column: string; list: GroupRow[]; total: number; capped: boolean; failed: boolean } | null>(null)
  const groups = groupsState?.column === groupBy ? groupsState : null
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set())
  const [groupRows, setGroupRows] = useState<Record<string, GroupRowsState<Row>>>({})
  const openRef = useRef(openGroups)
  openRef.current = openGroups
  const rowsRef = useRef(groupRows)
  rowsRef.current = groupRows
  // Only the newest reading may write: a slow answer for the previous filter must not land after the new one.
  const seq = useRef(0)

  const loadGroup = useCallback(async (key: string, append = false) => {
    const started = seq.current
    const before = append ? rowsRef.current[key]?.rows ?? [] : []
    setGroupRows((all) => ({ ...all, [key]: { rows: all[key]?.rows ?? [], total: all[key]?.total ?? 0, loading: true } }))
    try {
      const q = new URLSearchParams(query)
      q.set("inGroup", groupBy)
      q.set("groupKey", key)
      q.set("offset", String(before.length))
      q.set("limit", String(pageSize))
      const json = await (await fetch(`${api}?${q}`, { headers: headers() })).json()
      if (started !== seq.current) return
      const seen = new Set(before.map((row) => row.id))
      const rows = json.success ? [...before, ...(json.data[rowsKey] as Row[]).filter((row) => !seen.has(row.id))] : before
      setGroupRows((all) => ({ ...all, [key]: { rows, total: json.success ? json.data.total : rows.length, loading: false } }))
    } catch {
      if (started === seq.current) setGroupRows((all) => ({ ...all, [key]: { rows: before, total: before.length, loading: false } }))
    }
  }, [api, groupBy, headers, pageSize, query, rowsKey])

  /** `keepOpen` — after an edit: the groups the person opened stay open. */
  const loadGroups = useCallback(async (keepOpen: boolean) => {
    const started = ++seq.current
    if (!grouped) { setGroupsState(null); return }
    const failed = () => setGroupsState({ column: groupBy, list: [], total: 0, capped: false, failed: true })
    try {
      const q = new URLSearchParams(query)
      q.set("groupBy", groupBy)
      const res = await fetch(`${api}?${q}`, { headers: headers() })
      const json = await res.json()
      if (started !== seq.current) return
      if (!res.ok || !json.success) { failed(); return }
      const list: GroupRow[] = json.data.groups
      setGroupsState({ column: groupBy, list, total: json.data.total, capped: json.data.capped === true, failed: false })
      // A few groups open at once; many start closed, so the screen is not one long list again.
      const open = keepOpen
        ? new Set([...openRef.current].filter((key) => list.some((group) => group.key === key)))
        : new Set(list.length <= 8 ? list.map((group) => group.key) : [])
      setOpenGroups(open)
      setGroupRows({})
      rowsRef.current = {}
      for (const key of open) void loadGroup(key)
    } catch {
      if (started === seq.current) failed()
    }
  }, [api, groupBy, grouped, headers, loadGroup, query])
  useEffect(() => { void loadGroups(false) }, [loadGroups])

  const toggleGroup = (key: string) => {
    const open = new Set(openGroups)
    if (open.has(key)) open.delete(key)
    else {
      open.add(key)
      if (!groupRows[key]) void loadGroup(key)
    }
    setOpenGroups(open)
  }

  /** The values a column offers to filter by: its groups under the other filters. */
  const loadFilterValues = async (column: string): Promise<GroupRow[] | null> => {
    const { [column]: _own, ...others } = columnFilters
    const q = withFilters(others)
    q.set("groupBy", column)
    try {
      const res = await fetch(`${api}?${q}`, { headers: headers() })
      const json = await res.json()
      return res.ok && json.success ? json.data.groups as GroupRow[] : null
    } catch { return null }
  }

  return {
    ownAccess, reloadOwnFields, ownFieldOf,
    catalog, shownColumns, setColumns,
    columnFilters, setColumnFilter, clearFilters: () => setColumnFilters({}), filterLabels, filterKind, mayBeEmpty, loadFilterValues,
    groupBy, setGroupBy, groupable, grouped, groups, openGroups, groupRows, toggleGroup, loadMoreOfGroup: (key: string) => void loadGroup(key, true),
    /** After an edit: the groups and what is open in them, read again. */
    refreshGroups: () => void loadGroups(true),
    pending, readView, revert, query,
    /** What a new saved view remembers of the table. */
    snapshot: {
      ...(columns ? { columns } : {}),
      ...(Object.keys(columnFilters).length > 0 ? { columnFilters } : {}),
      ...(groupBy ? { groupBy } : {}),
    },
  }
}

export type ListTableState<Row extends ListTableRow> = ReturnType<typeof useListTable<Row>>
