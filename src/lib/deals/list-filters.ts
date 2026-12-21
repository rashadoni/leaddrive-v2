/**
 * Filters by column and grouping of the deals list (owner 2026-12-07, mock «Шаги этапа и
 * группировка», «Давай»; Dynamics groups and filters a view by any column). The rules are
 * every list's (src/lib/list-filters.ts); this file says what columns a deal has.
 */
import type { OwnFieldDef } from "@/lib/custom-fields/own-fields"
import {
  filterKindOf,
  filtersWhere,
  groupAsFilter,
  groupableBy,
  permissionFieldOf,
  type ColumnFilter,
  type ColumnFilterKind,
  type ListColumnSpecs,
  type ListWhere,
} from "@/lib/list-filters"

export { COLUMN_FILTER_VALUES_MAX, monthKey, ownGroupKey, ownGroupKeys, readColumnFilters } from "@/lib/list-filters"
export type { ColumnFilter, ColumnFilterKind } from "@/lib/list-filters"

/** A stage, a sum, a probability and the moment of creation are always there. */
const DEAL_COLUMN_SPECS: ListColumnSpecs = {
  stage: { kind: "values", field: "stage", permission: null },
  owner: { kind: "values", field: "assignedTo", nullable: true },
  company: { kind: "values", field: "companyId", nullable: true },
  value: { kind: "number", field: "valueAmount" },
  probability: { kind: "number", field: "probability" },
  expectedClose: { kind: "date", field: "expectedClose", nullable: true, groupByMonth: true },
  createdAt: { kind: "date", field: "createdAt" },
  stageChangedAt: { kind: "date", field: "stageChangedAt", nullable: true },
}

type OwnDefs = readonly Pick<OwnFieldDef, "fieldName" | "fieldType">[]

/** What a column of the deals list is filtered by; null — not filterable. */
export const columnFilterKind = (columnId: string, ownFields: OwnDefs): ColumnFilterKind | null =>
  filterKindOf(DEAL_COLUMN_SPECS, columnId, ownFields)

/** Columns a deal list can be grouped by: choices only, and the close date by month. */
export const groupableColumn = (columnId: string, ownFields: OwnDefs): boolean =>
  groupableBy(DEAL_COLUMN_SPECS, columnId, ownFields)

/** The deal field a column reads, for the role's field permissions. */
export const columnPermissionField = (columnId: string): string | null => permissionFieldOf(DEAL_COLUMN_SPECS, columnId)

export const columnFiltersWhere = (
  filters: Record<string, ColumnFilter>,
  ownFields: OwnDefs,
  visible: (field: string) => boolean,
  anyNull: unknown,
): ListWhere[] => filtersWhere(DEAL_COLUMN_SPECS, filters, ownFields, visible, anyNull)

/** A group as a filter on its column: the deals of one group are the list with this filter added. */
export const groupFilter = (column: string, key: string): ColumnFilter => groupAsFilter(DEAL_COLUMN_SPECS, column, key)
