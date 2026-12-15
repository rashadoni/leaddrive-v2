"use client"

/**
 * A list as a table of chosen columns (owner 2026-12-13, mock «Свои поля у компаний»):
 * the head sorts and filters, rows may be grouped, the organisation's own fields are
 * changed in place. What the list holds and how it is read is `useListTable`; the page
 * gives the cells of its standard columns, the name and the actions of a row.
 */

import { OwnMultiCell, OwnMultiChips, chosenOf } from "@/components/custom-fields/own-multi-choice"
import { useState, type ReactNode } from "react"
import { CheckSquare, ListFilter, Loader2, Lock, MinusSquare, Square } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { InfoHint } from "@/components/info-hint"
import { InlineCustomFieldCell, InlineDateCell } from "@/components/tasks/inline-tasks-table"
import { ActiveFilters, ColumnFilterPopover, GroupHeaderRow, SortButton, type GroupRow, type ListNoun } from "@/components/deals/list-filters"
import { useOwnValueText, type OwnFieldsAccess } from "@/components/custom-fields/own-fields-panel"
import type { OwnFieldDef, OwnFieldValue } from "@/lib/custom-fields/own-fields"
import { formatDate } from "@/lib/format-date"
import type { ColumnFilter } from "@/lib/list-filters"
import { ownColumnField } from "@/lib/list-columns"
import { ownSortKey, parseOwnSort } from "@/lib/list-own-sort"
import type { ListTableRow, ListTableState } from "./use-list-table"

type Direction = "asc" | "desc"
/** The `sort` values of a standard column's header. */
export type ColumnSorts = Readonly<Record<string, { asc: string; desc: string } | undefined>>

/** The column and the direction a `sort` value stands for; null — not a column's. */
export function readSort(sort: string, sorts: ColumnSorts): { column: string; direction: Direction } | null {
  const own = parseOwnSort(sort)
  if (own) return { column: `own:${own.field}`, direction: own.direction }
  for (const [column, keys] of Object.entries(sorts)) {
    if (keys?.asc === sort) return { column, direction: "asc" }
    if (keys?.desc === sort) return { column, direction: "desc" }
  }
  return null
}

interface Naming {
  /** The label of a standard column. */
  standardLabel: (column: string) => string
  /** A standard column's value in words, when the key is not the words (a status). */
  standardValue?: (column: string, key: string) => string | null
}

/** Columns and values as the screen says them. */
export function useListTableWords<Row extends ListTableRow>(table: ListTableState<Row>, { standardLabel, standardValue }: Naming) {
  const t = useTranslations("listFilters")
  const locale = useLocale()
  const columnLabel = (column: string): string => {
    const own = ownColumnField(column)
    return own === null ? standardLabel(column) : table.ownFieldOf(column)?.fieldLabel ?? own
  }
  const valueLabel = (column: string, key: string, label: string | null = null): string => {
    if (key === "") return t("notSet")
    if (table.ownFieldOf(column)?.fieldType === "boolean") return key === "true" ? t("yes") : t("no")
    return label ?? (ownColumnField(column) === null ? standardValue?.(column, key) : null) ?? key
  }
  const filterText = (column: string, filter: ColumnFilter): string => {
    const name = columnLabel(column)
    if ("empty" in filter) return `${name}: ${t("notSet")}`
    if ("contains" in filter) return `${name}: «${filter.contains}»`
    if ("values" in filter) {
      const words = filter.values.map((value) => table.filterLabels[column]?.[value] ?? valueLabel(column, value))
      return `${name}: ${words.length > 3 ? t("valuesCount", { count: words.length }) : words.join(", ")}`
    }
    const isDate = table.filterKind(column) === "date"
    const show = (value: string) => (isDate ? formatDate(`${value}T00:00:00Z`, locale, { timeZone: "UTC" }) || value : Number(value).toLocaleString(locale))
    if (filter.min !== undefined && filter.max !== undefined) return `${name}: ${t("between", { from: show(filter.min), to: show(filter.max) })}`
    return `${name}: ${filter.min !== undefined ? t("fromOnly", { from: show(filter.min) }) : t("toOnly", { to: show(filter.max ?? "") })}`
  }
  return { columnLabel, valueLabel, filterText }
}
export type ListTableWords = ReturnType<typeof useListTableWords>

/** «Группировать» and the filters in force, above the table. */
export function ListTableControls<Row extends ListTableRow>({ table, words, noun, total }: {
  table: ListTableState<Row>
  words: ListTableWords
  noun: ListNoun
  total: number
}) {
  const t = useTranslations("listFilters")
  return (
    <div className="flex flex-wrap items-center gap-2" data-list-grouping>
      <label htmlFor={`${noun}-group-by`} className="text-xs text-muted-foreground">{t("groupBy")}</label>
      <select
        id={`${noun}-group-by`}
        value={table.groupable.includes(table.groupBy) ? table.groupBy : ""}
        onChange={(event) => table.setGroupBy(event.target.value)}
        className="h-8 rounded-md border border-input bg-card px-2 text-xs"
      >
        <option value="">{t("noGrouping")}</option>
        {table.groupable.map((column) => <option key={column} value={column}>{words.columnLabel(column)}</option>)}
      </select>
      <div className="min-w-0 flex-1 basis-[260px]">
        <ActiveFilters
          chips={Object.entries(table.columnFilters).map(([column, filter]) => ({ column, text: words.filterText(column, filter) }))}
          onRemove={(column) => table.setColumnFilter(column, null)}
          onClear={table.clearFilters}
          total={table.grouped ? table.groups?.total ?? null : total}
          noun={noun}
        />
      </div>
    </div>
  )
}

/** One of the organisation's own fields in a row: changed in place by whoever may, read by everyone else. */
export function OwnFieldCell({ def, row, access, onSave }: {
  def: OwnFieldDef
  row: ListTableRow
  access: Pick<OwnFieldsAccess, "editable" | "mayChangeLocked">
  /** Absent — the reader may not change the record at all. */
  onSave?: (value: unknown) => Promise<void>
}) {
  const valueText = useOwnValueText()
  const value = row.customFields?.[def.fieldName] ?? null
  const mayChange = !!onSave && access.editable && (!def.adminOnly || access.mayChangeLocked)
  if (!mayChange) {
    if (def.fieldType === "multiselect") return <OwnMultiChips value={chosenOf(value)} />
    return <span className="text-muted-foreground">{valueText(def, value as OwnFieldValue | null) ?? "—"}</span>
  }
  if (def.fieldType === "multiselect") {
    return <OwnMultiCell fieldName={def.fieldName} label={def.fieldLabel} options={def.options} value={value} onSave={onSave} />
  }
  if (def.fieldType === "date") {
    // «completed»: a day of the organisation's own is a fact, not a deadline — never red.
    return <InlineDateCell value={typeof value === "string" ? value : null} status="completed" text={valueText(def, value as OwnFieldValue | null)} onSave={onSave} />
  }
  return <InlineCustomFieldCell def={{ ...def, isActive: true }} value={value} onSave={(next) => onSave(next === "" ? null : next)} />
}

/** Under a phone's card: up to four own fields of the shown columns that hold a value. */
export function OwnFieldsLine<Row extends ListTableRow>({ table, row }: { table: ListTableState<Row>; row: Row }) {
  const valueText = useOwnValueText()
  const items = table.shownColumns.flatMap((column) => {
    const def = table.ownFieldOf(column)
    const text = def ? valueText(def, (row.customFields?.[def.fieldName] ?? null) as OwnFieldValue | null) : null
    return def && text ? [{ column, label: def.fieldLabel, text }] : []
  }).slice(0, 4)
  if (items.length === 0) return null
  return (
    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs" data-card-columns>
      {items.map((item) => (
        <span key={item.column} className="min-w-0 truncate text-muted-foreground">{item.label}: <span className="text-foreground">{item.text}</span></span>
      ))}
    </div>
  )
}

interface Props<Row extends ListTableRow> {
  table: ListTableState<Row>
  words: ListTableWords
  noun: ListNoun
  rows: Row[]
  /** The name's header — always the first column. */
  nameLabel: string
  emptyText: string
  renderName: (row: Row) => ReactNode
  renderCell: (row: Row, column: string) => ReactNode
  renderActions?: (row: Row) => ReactNode
  /** What a column means, on ⓘ beside its name; "name" is the first column. */
  hintOf?: (column: string) => string | undefined
  /** Right-aligned standard columns (numbers). */
  numeric?: readonly string[]
  selected: ReadonlySet<string>
  onSelect: (ids: string[], on: boolean) => void
  sort: string
  sorts: ColumnSorts
  onSort: (sort: string) => void
  onSaveOwn?: (row: Row, field: string, value: unknown) => Promise<void>
  /** A phone draws cards of its own; the table is for the rest. */
  renderCard: (row: Row) => ReactNode
}

export function ListTable<Row extends ListTableRow>({
  table, words, noun, rows, nameLabel, emptyText, renderName, renderCell, renderActions, hintOf, numeric = [],
  selected, onSelect, sort, sorts, onSort, onSaveOwn, renderCard,
}: Props<Row>) {
  const t = useTranslations("listFilters")
  const tlc = useTranslations("listColumns")
  const tc = useTranslations("common")
  const [filterOpen, setFilterOpen] = useState<{ column: string; anchor: HTMLElement } | null>(null)
  const { shownColumns, ownAccess, grouped, groups, openGroups, groupRows } = table
  const sorted = readSort(sort, sorts)
  const colSpan = shownColumns.length + 2 + (renderActions ? 1 : 0)
  // «Select all» takes the rows on screen: of the open groups, when the list is grouped.
  const visibleRows = grouped ? [...openGroups].flatMap((key) => groupRows[key]?.rows ?? []) : rows
  const allSelected = visibleRows.length > 0 && visibleRows.every((row) => selected.has(row.id))
  const someSelected = !allSelected && visibleRows.some((row) => selected.has(row.id))

  const head = (column: string, name: string, label: ReactNode, sortKeys: { asc: string; desc: string } | undefined) => {
    const filterable = column !== "name" && table.filterKind(column) !== null
    const active = !!table.columnFilters[column]
    return (
      <span className="inline-flex items-center gap-1.5">
        {sortKeys
          ? <SortButton name={name} direction={sorted?.column === column ? sorted.direction : null} onSort={(direction) => onSort(sortKeys[direction])}>{label}</SortButton>
          : label}
        {hintOf?.(column) && <InfoHint text={hintOf(column)!} size={12} />}
        {filterable && (
          <button
            type="button"
            data-column-filter={column}
            aria-expanded={filterOpen?.column === column}
            aria-label={t("filterBy", { column: name })}
            title={t("filterBy", { column: name })}
            onClick={(event) => setFilterOpen(filterOpen?.column === column ? null : { column, anchor: event.currentTarget })}
            className={cn("rounded p-0.5 hover:bg-background hover:text-foreground", active ? "text-primary" : "opacity-60")}
          >
            <ListFilter className="h-3.5 w-3.5" aria-hidden />
          </button>
        )}
      </span>
    )
  }

  const renderRow = (row: Row) => {
    const isSelected = selected.has(row.id)
    return (
      <tr key={row.id} data-list-row={row.id} className={cn("border-b border-border last:border-0 transition-colors hover:bg-muted/50", isSelected && "bg-primary/[0.04]")}>
        <td className="w-10 px-3 py-2.5">
          <button type="button" aria-label={tc("selectRow")} aria-pressed={isSelected} className="rounded p-0.5 hover:bg-muted" onClick={() => onSelect([row.id], !isSelected)}>
            {isSelected ? <CheckSquare className="h-4 w-4 text-primary" /> : <Square className="h-4 w-4 text-muted-foreground" />}
          </button>
        </td>
        <td className="px-4 py-2.5">{renderName(row)}</td>
        {shownColumns.map((column) => {
          const def = table.ownFieldOf(column)
          return (
            <td
              key={column}
              data-cell={column}
              className={cn("px-4 py-2.5", (def ? def.fieldType === "number" : numeric.includes(column)) && "text-right tabular-nums")}
            >
              {def
                ? <OwnFieldCell def={def} row={row} access={ownAccess} onSave={onSaveOwn && ((value) => onSaveOwn(row, def.fieldName, value))} />
                : renderCell(row, column)}
            </td>
          )
        })}
        {renderActions && <td className="px-4 py-2.5 text-right">{renderActions(row)}</td>}
      </tr>
    )
  }

  const groupLabel = (group: GroupRow) => words.valueLabel(table.groupBy, group.key, group.label)
  const moreOf = (key: string) => {
    const state = groupRows[key]
    if (!state) return null
    if (state.loading) return <Loader2 className="mx-auto h-4 w-4 animate-spin text-muted-foreground" />
    const left = state.total - state.rows.length
    return left > 0 ? <Button variant="ghost" size="sm" onClick={() => table.loadMoreOfGroup(key)}>{t("moreInGroup", { count: left })}</Button> : null
  }
  const nothing = groups?.failed ? t("groupsFailed") : emptyText

  return (
    <>
      <div className="space-y-2 md:hidden" data-list-cards>
        {grouped
          ? groups && (groups.list.length === 0
              ? <p className="py-8 text-center text-sm text-muted-foreground">{nothing}</p>
              : groups.list.map((group) => {
                  const open = openGroups.has(group.key)
                  return (
                    <div key={group.key} className="space-y-2" data-group-card={group.key}>
                      <button type="button" aria-expanded={open} onClick={() => table.toggleGroup(group.key)} className="flex w-full flex-wrap items-center gap-x-2 rounded-lg bg-muted/50 px-3 py-2 text-left text-sm">
                        <span className="font-semibold">{groupLabel(group)}</span>
                        <span className="text-xs text-muted-foreground">{t(`${noun}Count`, { count: group.count })}</span>
                      </button>
                      {open && (groupRows[group.key]?.rows ?? []).map(renderCard)}
                      {open && <div className="text-center">{moreOf(group.key)}</div>}
                    </div>
                  )
                }))
          : rows.length === 0
            ? <p className="py-8 text-center text-sm text-muted-foreground">{emptyText}</p>
            : rows.map(renderCard)}
      </div>

      <div className="hidden overflow-hidden rounded-lg border border-border md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-sm" style={{ minWidth: 330 + shownColumns.length * 120 }} data-list-table>
            <thead>
              <tr className="border-b border-border bg-muted text-left text-xs font-medium text-muted-foreground">
                <th className="w-10 px-3 py-3">
                  <button type="button" aria-label={tc("selectAllRows")} className="rounded p-0.5 hover:bg-muted" onClick={() => onSelect(visibleRows.map((row) => row.id), !allSelected)}>
                    {allSelected ? <CheckSquare className="h-4 w-4 text-primary" /> : someSelected ? <MinusSquare className="h-4 w-4 text-primary" /> : <Square className="h-4 w-4 text-muted-foreground" />}
                  </button>
                </th>
                <th className="min-w-[200px] px-4 py-3 font-medium">{head("name", nameLabel, nameLabel, sorts.name)}</th>
                {shownColumns.map((column) => {
                  const def = table.ownFieldOf(column)
                  const locked = !!def?.adminOnly && !ownAccess.mayChangeLocked
                  const name = words.columnLabel(column)
                  return (
                    <th
                      key={column}
                      data-list-column={column}
                      className={cn("whitespace-nowrap px-4 py-3 font-medium", (def ? def.fieldType === "number" : numeric.includes(column)) && "text-right")}
                    >
                      {head(
                        column,
                        name,
                        <span className="inline-flex items-center gap-1" title={locked ? tlc("lockedCell") : undefined}>
                          {name}{locked && <Lock className="h-3 w-3" aria-label={tlc("lockedCell")} />}
                        </span>,
                        def ? { asc: ownSortKey(def.fieldName, "asc"), desc: ownSortKey(def.fieldName, "desc") } : sorts[column],
                      )}
                    </th>
                  )
                })}
                {renderActions && <th className="w-20 px-4 py-3" />}
              </tr>
            </thead>
            <tbody>
              {grouped
                ? groups && (groups.list.length === 0
                    ? <tr><td colSpan={colSpan} className="px-4 py-12 text-center text-muted-foreground">{nothing}</td></tr>
                    : groups.list.flatMap((group) => {
                        const open = openGroups.has(group.key)
                        const more = open ? moreOf(group.key) : null
                        return [
                          <GroupHeaderRow key={`g:${group.key}`} groupKey={group.key} colSpan={colSpan} label={groupLabel(group)} count={group.count} sumsText="" open={open} onToggle={() => table.toggleGroup(group.key)} noun={noun} />,
                          ...(open ? (groupRows[group.key]?.rows ?? []).map(renderRow) : []),
                          ...(more ? [<tr key={`m:${group.key}`} className="border-b border-border"><td colSpan={colSpan} className="px-4 py-2 text-center">{more}</td></tr>] : []),
                        ]
                      }))
                : rows.length === 0
                  ? <tr><td colSpan={colSpan} className="px-4 py-12 text-center text-muted-foreground">{emptyText}</td></tr>
                  : rows.map(renderRow)}
            </tbody>
          </table>
        </div>
        {grouped && groups?.capped && (
          <div className="border-t border-border bg-amber-50 px-4 py-2 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">{t("groupsCappedRecords")}</div>
        )}
      </div>

      {filterOpen && table.filterKind(filterOpen.column) && (
        <ColumnFilterPopover
          key={filterOpen.column}
          anchor={filterOpen.anchor}
          columnLabel={words.columnLabel(filterOpen.column)}
          kind={table.filterKind(filterOpen.column)!}
          current={table.columnFilters[filterOpen.column]}
          loadOptions={async () => {
            const values = await table.loadFilterValues(filterOpen.column)
            return values && values.map((value) => ({ key: value.key, label: words.valueLabel(filterOpen.column, value.key, value.label), count: value.count }))
          }}
          canBeEmpty={table.mayBeEmpty(filterOpen.column)}
          onApply={(filter, labels) => { table.setColumnFilter(filterOpen.column, filter, labels); setFilterOpen(null) }}
          onClose={() => setFilterOpen(null)}
        />
      )}
    </>
  )
}
