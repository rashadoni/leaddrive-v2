"use client"

/**
 * The columns of /tasks between its two memories (src/lib/tasks/table-columns.ts): with no saved
 * view applied, a change is the person's own and stays in the browser, as it did before views
 * remembered columns; with one applied it is a change of that view, for the view bar to save.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import { useColumnChoice } from "@/components/list-columns/use-column-choice"
import type { ListColumnCatalog } from "@/lib/list-columns"
import { hiddenTaskColumns, shownTaskColumns, TASK_COLUMNS } from "@/lib/tasks/table-columns"
import { useHiddenTaskColumns, type CustomFieldDef } from "@/components/tasks/inline-tasks-table"

const ORDER_KEY = "tasks-table-column-order"

function storedOrder(): string[] {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(ORDER_KEY) ?? "null")
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : []
  } catch { return [] }
}

export function useTaskColumns(customFieldDefs: readonly CustomFieldDef[]) {
  const fields = useMemo(() => customFieldDefs.filter((field) => field.isActive), [customFieldDefs])
  const { hidden, setHidden, personal } = useHiddenTaskColumns(customFieldDefs)
  const [order, setOrder] = useState<string[]>([])
  // After hydration, like the hidden columns themselves.
  useEffect(() => { setOrder(storedOrder()) }, [])
  const [viewApplied, setViewApplied] = useState(false)
  const catalog = useMemo<ListColumnCatalog>(() => ({
    standard: TASK_COLUMNS,
    defaults: shownTaskColumns(hidden, fields, order),
    ownFields: fields.map((field) => field.fieldName),
  }), [hidden, fields, order])
  const choice = useColumnChoice(catalog)

  const { readView: readChoice } = choice
  const readView = useCallback((filters: Record<string, unknown>, apply: boolean) => {
    setViewApplied(true)
    readChoice(filters, apply)
  }, [readChoice])

  const change = (next: string[]) => {
    if (viewApplied) { choice.setColumns(next); return }
    setOrder(next)
    try { window.localStorage.setItem(ORDER_KEY, JSON.stringify(next)) } catch { /* full or disabled: the choice lives until a reload */ }
    setHidden(new Set(hiddenTaskColumns(next, fields)))
  }

  return {
    catalog, fields, shown: choice.shown, open: choice.open, setOpen: choice.setOpen, change,
    pending: choice.pending, revert: choice.revert,
    readView,
    /** The applied view was deleted: back to the person's own columns. */
    clearView: () => { setViewApplied(false); readChoice({}, true) },
    /** What a new saved view remembers: the columns somebody chose, never the organisation's default. */
    snapshot: choice.columns !== null || personal ? { columns: choice.shown } : {},
  }
}
