"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight, Loader2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { ColumnFilter, ColumnFilterKind } from "@/lib/deals/list-filters"

/** Which records a list holds: the counters name them. */
export type ListNoun = "deals" | "companies" | "contacts" | "leads"

/** A value a column offers to filter by: the key the server reads, the words, how many records. */
export interface FilterOption { key: string; label: string; count: number }
export interface GroupRow { key: string; label: string | null; count: number; sums: { currency: string; amount: number }[] | null }

/** Sums by currency, never added across currencies: «24 000 AZN · 3 200 USD». */
export function useSumsText(): (sums: GroupRow["sums"]) => string {
  const locale = useLocale()
  return (sums) => (sums ?? []).map((sum) => `${sum.amount.toLocaleString(locale)} ${sum.currency}`).join(" · ")
}

/** The header of a filterable column: its name, and the popover under it. */
export function FilterableHead({
  label, name, active, open, onToggle, testId,
}: { label: React.ReactNode; name: string; active: boolean; open: boolean; onToggle: (anchor: HTMLElement) => void; testId: string }) {
  const t = useTranslations("listFilters")
  return (
    <button
      type="button"
      data-column-filter={testId}
      aria-expanded={open}
      aria-label={t("filterBy", { column: name })}
      onClick={(event) => onToggle(event.currentTarget)}
      className={cn("inline-flex items-center gap-1 rounded px-1 -mx-1 hover:text-foreground", active && "text-primary font-semibold")}
    >
      {label}
      <ChevronDown className="h-3 w-3" aria-hidden />
    </button>
  )
}

/**
 * The filter of one column, opened from its header. A choice offers the values the
 * records hold (with their counts, from the server); an amount or a date — «from / to»;
 * text — «contains». «Сбросить» removes the filter, «Применить» sets it.
 */
export function ColumnFilterPopover({
  anchor, columnLabel, kind, current, loadOptions, canBeEmpty, money = false, onApply, onClose,
}: {
  anchor: HTMLElement
  columnLabel: string
  kind: ColumnFilterKind
  current: ColumnFilter | undefined
  /** For a choice: the values with their counts, under the other filters. */
  loadOptions?: () => Promise<FilterOption[] | null>
  /** A date that may be unset offers «not set». */
  canBeEmpty: boolean
  /** The column is an amount of money: say that currencies are not converted. */
  money?: boolean
  onApply: (filter: ColumnFilter | null, labels?: Record<string, string>) => void
  onClose: () => void
}) {
  const t = useTranslations("listFilters")
  const box = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ left: number; top: number }>({ left: 0, top: 0 })
  const [options, setOptions] = useState<FilterOption[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [chosen, setChosen] = useState<Set<string> | null>(current && "values" in current ? new Set(current.values) : null)
  const [find, setFind] = useState("")
  const [min, setMin] = useState(current && "min" in current ? current.min ?? "" : "")
  const [max, setMax] = useState(current && "max" in current ? current.max ?? "" : "")
  const [contains, setContains] = useState(current && "contains" in current ? current.contains : "")
  const [onlyEmpty, setOnlyEmpty] = useState(!!current && "empty" in current)

  useLayoutEffect(() => {
    const rect = anchor.getBoundingClientRect()
    const width = 288
    setPlace({ left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), top: rect.bottom + 6 })
  }, [anchor])

  useEffect(() => {
    if (kind !== "values" || !loadOptions) return
    let alive = true
    loadOptions().then((list) => { if (alive) { if (list) setOptions(list); else setFailed(true) } }).catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind])

  useEffect(() => {
    const away = (event: MouseEvent) => {
      if (box.current?.contains(event.target as Node) || anchor.contains(event.target as Node)) return
      onClose()
    }
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }
    document.addEventListener("mousedown", away)
    document.addEventListener("keydown", key)
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", key) }
  }, [anchor, onClose])

  const apply = () => {
    if (kind === "values") {
      if (!options || !chosen || chosen.size === 0 || chosen.size === options.length) { onApply(null); return }
      const labels = Object.fromEntries(options.filter((option) => chosen.has(option.key)).map((option) => [option.key, option.label]))
      onApply({ values: options.filter((option) => chosen.has(option.key)).map((option) => option.key) }, labels)
      return
    }
    if (onlyEmpty) { onApply({ empty: true }); return }
    if (kind === "text") { onApply(contains.trim() ? { contains: contains.trim() } : null); return }
    const range: { min?: string; max?: string } = {}
    if (min.trim()) range.min = min.trim().replace(/\s/g, "").replace(",", ".")
    if (max.trim()) range.max = max.trim().replace(/\s/g, "").replace(",", ".")
    onApply(range.min || range.max ? range : null)
  }

  const shown = (options ?? []).filter((option) => !find.trim() || option.label.toLocaleLowerCase().includes(find.trim().toLocaleLowerCase()))
  const isChecked = (key: string) => (chosen ? chosen.has(key) : true)
  const toggle = (key: string) => {
    const next = new Set(chosen ?? (options ?? []).map((option) => option.key))
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setChosen(next)
  }

  return (
    <div
      ref={box}
      role="dialog"
      aria-label={columnLabel}
      data-column-filter-popover
      style={{ left: place.left, top: place.top }}
      className="fixed z-50 w-72 rounded-xl border border-border bg-card p-3 text-sm shadow-lg"
    >
      <p className="mb-2 font-semibold">{columnLabel}</p>
      {kind === "values" ? (
        options === null ? (
          failed
            ? <p className="text-[13px] text-red-600 dark:text-red-400">{t("valuesFailed")}</p>
            : <p className="flex items-center gap-2 text-[13px] text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />{t("loading")}</p>
        ) : (
          <>
            {options.length > 8 && (
              <input
                value={find}
                onChange={(event) => setFind(event.target.value)}
                placeholder={t("find")}
                className="mb-2 h-8 w-full rounded-lg border border-input bg-background px-2 text-[13px]"
              />
            )}
            <div className="mb-1 flex gap-3 text-[12px]">
              <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setChosen(new Set(options.map((o) => o.key)))}>{t("all")}</button>
              <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setChosen(new Set())}>{t("none")}</button>
            </div>
            <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
              {shown.length === 0 && <p className="text-[13px] text-muted-foreground">{t("noValues")}</p>}
              {shown.map((option) => (
                <label key={option.key} data-filter-option={option.key} className="flex cursor-pointer items-center gap-2">
                  <input type="checkbox" className="h-4 w-4" checked={isChecked(option.key)} onChange={() => toggle(option.key)} />
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  <span className="text-[12px] text-muted-foreground tabular-nums">{option.count}</span>
                </label>
              ))}
            </div>
          </>
        )
      ) : kind === "text" ? (
        <label className="grid gap-1">
          <span className="text-[12px] text-muted-foreground">{t("contains")}</span>
          <input data-filter-contains value={contains} disabled={onlyEmpty} onChange={(event) => setContains(event.target.value)} className="h-8 rounded-lg border border-input bg-background px-2 text-[13px]" />
        </label>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1">
            <span className="text-[12px] text-muted-foreground">{t("from")}</span>
            <input data-filter-min type={kind === "date" ? "date" : "text"} inputMode={kind === "number" ? "decimal" : undefined} value={min} disabled={onlyEmpty} onChange={(event) => setMin(event.target.value)} className="h-8 rounded-lg border border-input bg-background px-2 text-[13px]" />
          </label>
          <label className="grid gap-1">
            <span className="text-[12px] text-muted-foreground">{t("to")}</span>
            <input data-filter-max type={kind === "date" ? "date" : "text"} inputMode={kind === "number" ? "decimal" : undefined} value={max} disabled={onlyEmpty} onChange={(event) => setMax(event.target.value)} className="h-8 rounded-lg border border-input bg-background px-2 text-[13px]" />
          </label>
          {kind === "number" && money && <p className="col-span-2 text-[12px] text-muted-foreground">{t("noConversion")}</p>}
        </div>
      )}
      {kind !== "values" && canBeEmpty && (
        <label className="mt-2 flex items-center gap-2 text-[13px]">
          <input type="checkbox" className="h-4 w-4" checked={onlyEmpty} onChange={(event) => setOnlyEmpty(event.target.checked)} />
          {t("onlyEmpty")}
        </label>
      )}
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="ghost" size="sm" className="h-8" onClick={() => onApply(null)}>{t("reset")}</Button>
        <Button size="sm" className="h-8" data-filter-apply onClick={apply}>{t("apply")}</Button>
      </div>
    </div>
  )
}

/** The filters in force, one chip each, and how many records they leave. */
export function ActiveFilters({
  chips, onRemove, onClear, total, noun = "deals",
}: {
  chips: { column: string; text: string }[]
  onRemove: (column: string) => void
  onClear: () => void
  total: number | null
  noun?: ListNoun
}) {
  const t = useTranslations("listFilters")
  if (chips.length === 0) return null
  return (
    <div data-active-filters className="flex flex-wrap items-center gap-1.5">
      {chips.map((chip) => (
        <span key={chip.column} data-filter-chip={chip.column} className="inline-flex items-center gap-1 rounded-full bg-primary/10 py-0.5 pl-2.5 pr-1 text-[12px] font-semibold text-primary">
          {chip.text}
          <button type="button" aria-label={t("removeFilter", { filter: chip.text })} className="flex h-5 w-5 items-center justify-center rounded-full hover:bg-primary/15" onClick={() => onRemove(chip.column)}>
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <button type="button" className="text-[12px] font-semibold text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={onClear}>{t("clearAll")}</button>
      {total !== null && <span data-filtered-total className="ml-auto text-[12px] text-muted-foreground">{t(`${noun}Count`, { count: total })}</span>}
    </div>
  )
}

/** The arrows beside a column's name: click — ascending, again — descending. */
export function SortButton({ name, direction, onSort, children }: {
  name: string
  /** How the list is sorted by this column now; null — by another one. */
  direction: "asc" | "desc" | null
  onSort: (direction: "asc" | "desc") => void
  children?: React.ReactNode
}) {
  const t = useTranslations("listFilters")
  const Icon = direction === "asc" ? ArrowUp : direction === "desc" ? ArrowDown : ArrowUpDown
  return (
    <button
      type="button"
      data-sort-direction={direction ?? "none"}
      aria-label={t("sortBy", { column: name })}
      title={t("sortBy", { column: name })}
      onClick={() => onSort(direction === "asc" ? "desc" : "asc")}
      className={cn("inline-flex items-center gap-1 rounded px-1 -mx-1 hover:text-foreground", direction && "font-semibold text-foreground")}
    >
      {children}
      <Icon className={cn("h-3 w-3", direction ? "text-primary" : "opacity-50")} aria-hidden />
    </button>
  )
}

/** The header row of a group in the table: open/closed, its name, how many records, their sums. */
export function GroupHeaderRow({
  colSpan, label, count, sumsText, open, onToggle, groupKey, noun = "deals",
}: { colSpan: number; label: string; count: number; sumsText: string; open: boolean; onToggle: () => void; groupKey: string; noun?: ListNoun }) {
  const t = useTranslations("listFilters")
  return (
    <tr className="border-b border-border bg-muted/40" data-group-row={groupKey}>
      <td colSpan={colSpan} className="p-0">
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex w-full flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2.5 text-left hover:bg-muted/60">
          {open ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
          <span className="font-semibold">{label}</span>
          <span className="text-[13px] text-muted-foreground">{t(`${noun}Count`, { count })}</span>
          {sumsText && <span data-group-sums className="ml-auto text-[13px] font-semibold tabular-nums">{sumsText}</span>}
        </button>
      </td>
    </tr>
  )
}
