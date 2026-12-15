"use client"

/**
 * The columns of a list that has no own fields to filter or group by — contracts and tasks
 * (owner 2026-12-13, docs/module-plans/own-fields.md): which are shown, and whether that
 * differs from the applied saved view. The lists of records with own fields have the larger
 * `useListTable`, where columns are one of three things a view remembers.
 */

import { useCallback, useMemo, useState } from "react"
import { readColumns, sameColumns, visibleColumns, type ListColumnCatalog } from "@/lib/list-columns"

export function useColumnChoice(catalog: ListColumnCatalog) {
  /** null — nobody chose: the list's own default. */
  const [columns, setColumns] = useState<string[] | null>(null)
  const [saved, setSaved] = useState<string[] | null>(null)
  const [open, setOpen] = useState(false)
  const shown = useMemo(() => visibleColumns(catalog, columns), [catalog, columns])
  const changed = !sameColumns(columns ?? catalog.defaults, saved ?? catalog.defaults)
  const pending = useMemo<Record<string, unknown> | null>(
    () => (changed ? { columns: columns ?? [...catalog.defaults] } : null),
    [changed, columns, catalog.defaults],
  )
  /** A view's columns become what changes are counted from; `apply` — and what is shown. */
  const readView = useCallback((filters: Record<string, unknown>, apply: boolean) => {
    const next = readColumns(filters.columns)
    setSaved(next)
    if (apply) setColumns(next)
  }, [])
  return { columns, setColumns, shown, open, setOpen, pending, readView, revert: () => setColumns(saved) }
}
