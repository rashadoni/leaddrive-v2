"use client"

/**
 * «Столбцы» of a list: the button that says how many there are, and the panel
 * it opens — in place, above the table, not a window over it (owner 2026-12-05,
 * mock «Столбцы в списках»). On the left, what the table shows, in order; on
 * the right, what can be added: the list's standard columns and the
 * organisation's own fields. A person who may define fields can make a new one
 * here and gets it as a column at once.
 *
 * The panel only changes the list of column ids it is given
 * (src/lib/list-columns.ts). Keeping the choice — in a saved view — is the
 * page's and the view bar's business.
 */

import { useState } from "react"
import { ArrowDown, ArrowUp, Columns3, Lock, Plus, Search } from "lucide-react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import {
  LIST_COLUMNS_MAX,
  addColumn,
  addableColumns,
  fieldNameFromLabel,
  isOwnColumn,
  moveColumn,
  ownColumnField,
  ownColumnId,
  removeColumn,
  type ListColumnCatalog,
} from "@/lib/list-columns"
import type { OwnFieldDef, OwnFieldEntity } from "@/lib/custom-fields/own-fields"

/** The button of the chooser; the page puts it next to its saved views. */
export function ColumnChooserButton({ count, open, onToggle }: { count: number; open: boolean; onToggle: () => void }) {
  const t = useTranslations("listColumns")
  return (
    <Button
      type="button"
      size="sm"
      variant={open ? "selected" : "outline"}
      className="h-8 gap-1.5"
      aria-expanded={open}
      aria-controls="list-column-chooser"
      onClick={onToggle}
      data-column-chooser-button
    >
      <Columns3 className="h-4 w-4" />
      {t("button")}
      <span className="tabular-nums text-muted-foreground">{count}</span>
    </Button>
  )
}

const CREATABLE_TYPES = ["text", "number", "date", "boolean"] as const

interface Props {
  /** The columns drawn now, in order (ids that exist). */
  columns: string[]
  onChange: (columns: string[]) => void
  catalog: ListColumnCatalog
  /** The label of a standard column. */
  standardLabel: (id: string) => string
  /** The organisation's own fields the reader may see. */
  ownFields: readonly Pick<OwnFieldDef, "fieldName" | "fieldLabel">[]
  /** The record's name — always the first column. */
  nameLabel: string
  onClose: () => void
  /** Set when the reader may define fields: which kind of record a new field belongs to. */
  defineFor?: OwnFieldEntity | null
  /** After a field was made here: the page reads the fields again. */
  onFieldCreated?: () => Promise<void> | void
}

/** Where a field made here appears, in words; a deal is the plain one. */
const CREATE_HINT: Partial<Record<OwnFieldEntity, string>> = { company: "createHintCompany", contact: "createHintContact", lead: "createHintLead" }

export function ColumnChooserPanel({ columns, onChange, catalog, standardLabel, ownFields, nameLabel, onClose, defineFor, onFieldCreated }: Props) {
  const t = useTranslations("listColumns")
  const tf = useTranslations("forms")
  const tc = useTranslations("common")
  const [query, setQuery] = useState("")
  const [creating, setCreating] = useState(false)
  const [draft, setDraft] = useState<{ label: string; type: (typeof CREATABLE_TYPES)[number] }>({ label: "", type: "text" })
  const [busy, setBusy] = useState(false)
  const [createError, setCreateError] = useState("")

  const ownLabel = new Map(ownFields.map((def) => [def.fieldName, def.fieldLabel]))
  const label = (id: string) => {
    const field = ownColumnField(id)
    return field === null ? standardLabel(id) : ownLabel.get(field) ?? field
  }
  const addable = addableColumns(catalog, columns)
  const matches = (id: string) => label(id).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  const offered = { standard: addable.standard.filter(matches), own: addable.own.filter(matches) }
  const full = columns.length >= LIST_COLUMNS_MAX
  const typeLabel = (type: string) =>
    type === "number" ? tf("fieldTypeNumber") : type === "date" ? tf("fieldTypeDate") : type === "boolean" ? tf("fieldTypeBoolean") : tf("fieldTypeText")

  const createField = async () => {
    const fieldLabel = draft.label.trim()
    if (!fieldLabel || !defineFor) return
    setBusy(true)
    setCreateError("")
    try {
      const fieldName = fieldNameFromLabel(fieldLabel, ownFields.map((def) => def.fieldName))
      const res = await fetch("/api/v1/custom-fields", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entityType: defineFor, fieldName, fieldLabel, fieldType: draft.type }),
      })
      if (!res.ok) {
        setCreateError(t("createFailed"))
        return
      }
      await onFieldCreated?.()
      onChange(addColumn(columns, ownColumnId(fieldName)))
      setCreating(false)
      setDraft({ label: "", type: "text" })
    } catch {
      setCreateError(t("createFailed"))
    } finally {
      setBusy(false)
    }
  }

  const group = (title: string, ids: string[]) => ids.length > 0 && (
    <div className="space-y-1">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</p>
      <ul>
        {ids.map((id) => (
          <li key={id} className="flex items-center justify-between gap-3 border-b border-border py-2 last:border-0" data-addable-column={id}>
            <span className="min-w-0 truncate text-sm">{label(id)}</span>
            <Button type="button" size="sm" variant="outline" className="h-8 shrink-0 gap-1" disabled={full} onClick={() => onChange(addColumn(columns, id))}>
              <Plus className="h-3.5 w-3.5" />{t("add")}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )

  return (
    <section
      id="list-column-chooser"
      aria-label={t("title")}
      className="rounded-xl border border-border bg-card p-4 shadow-sm"
      data-column-chooser
    >
      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-2" data-columns-shown>
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="text-sm font-semibold">{t("inTable")}</h3>
            <span className="text-xs tabular-nums text-muted-foreground">{t("inTableCount", { count: columns.length, max: LIST_COLUMNS_MAX })}</span>
          </div>
          <ul>
            <li className="flex items-center justify-between gap-3 border-b border-border py-2 text-sm">
              <span className="min-w-0 truncate font-medium">{nameLabel}</span>
              <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"><Lock className="h-3 w-3" aria-hidden="true" />{t("nameFixed")}</span>
            </li>
            {columns.map((id, index) => (
              <li key={id} className="flex items-center justify-between gap-3 border-b border-border py-2 last:border-0" data-shown-column={id}>
                <span className="flex min-w-0 items-center gap-2 text-sm">
                  <span className="truncate">{label(id)}</span>
                  {isOwnColumn(id) && <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{t("ownTag")}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={index === 0} aria-label={t("moveUp", { label: label(id) })} onClick={() => onChange(moveColumn(columns, id, -1))}>
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={index === columns.length - 1} aria-label={t("moveDown", { label: label(id) })} onClick={() => onChange(moveColumn(columns, id, 1))}>
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                  <Button type="button" size="sm" variant="ghost" className="h-8" onClick={() => onChange(removeColumn(columns, id))}>{t("remove")}</Button>
                </span>
              </li>
            ))}
          </ul>
          {full && <p className="text-xs text-muted-foreground">{t("limit", { max: LIST_COLUMNS_MAX })}</p>}
        </div>

        <div className="space-y-3" data-columns-addable>
          <h3 className="text-sm font-semibold">{t("canAdd")}</h3>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label={t("search")} placeholder={t("search")} value={query} onChange={(event) => setQuery(event.target.value)} className="pl-9" />
          </div>
          {group(t("groupStandard"), offered.standard)}
          {group(t("groupOwn"), offered.own)}
          {offered.standard.length + offered.own.length === 0 && (
            <p className="py-2 text-sm text-muted-foreground">{addable.standard.length + addable.own.length === 0 ? t("allAdded") : t("nothingFound")}</p>
          )}

          {defineFor && !creating && (
            <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => { setCreating(true); setCreateError("") }}>
              <Plus className="h-4 w-4" />{t("createOwn")}
            </Button>
          )}
          {defineFor && creating && (
            <form
              className="space-y-3 rounded-lg border border-border bg-muted/30 p-3"
              data-create-own-field
              onSubmit={(event) => { event.preventDefault(); void createField() }}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="new-own-field-label">{t("createName")}</Label>
                  <Input id="new-own-field-label" value={draft.label} maxLength={200} autoFocus disabled={busy} onChange={(event) => setDraft((d) => ({ ...d, label: event.target.value }))} />
                </div>
                <div>
                  <Label htmlFor="new-own-field-type">{t("createType")}</Label>
                  <Select id="new-own-field-type" value={draft.type} disabled={busy} onChange={(event) => setDraft((d) => ({ ...d, type: event.target.value as (typeof CREATABLE_TYPES)[number] }))}>
                    {CREATABLE_TYPES.map((type) => <option key={type} value={type}>{typeLabel(type)}</option>)}
                  </Select>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">{t(CREATE_HINT[defineFor] ?? "createHint")}</p>
              {createError && <p role="alert" className="text-sm text-red-600">{createError}</p>}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" variant="outline" disabled={busy || !draft.label.trim() || full}>{busy ? tc("saving") : t("createSubmit")}</Button>
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setCreating(false)}>{tc("cancel")}</Button>
              </div>
            </form>
          )}
        </div>
      </div>
      <div className="mt-4 flex justify-end border-t border-border pt-3">
        <Button type="button" size="sm" variant="outline" onClick={onClose}>{t("done")}</Button>
      </div>
    </section>
  )
}
