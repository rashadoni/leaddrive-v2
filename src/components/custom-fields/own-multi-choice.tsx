"use client"

/**
 * A «several values» own field (src/lib/custom-fields/own-fields.ts, `multiselect`) as it is filled:
 * every option is a button that is on or off, so what is chosen reads at a glance and a second
 * product is one more press (owner 2026-12-15: «я тут не могу выбрать ещё один продукт»).
 *
 * `OwnMultiChoice` — in a form and on a card. `OwnMultiCell` — in a list's cell: the chosen values
 * as chips, a press opens the same buttons with «Yadda saxla», so ticking three values is one save.
 */

import { useState } from "react"
import { Check } from "lucide-react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

/** The choices a stored value holds, whatever it was saved as. */
export function chosenOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string" && item.trim() !== "")
  return typeof value === "string" && value.trim() ? [value.trim()] : []
}

/** Options in the field's order, then a chosen value whose option was removed since — still shown, so it can be taken off. */
function shownOptions(options: readonly string[], chosen: readonly string[]): string[] {
  return [...options, ...chosen.filter((value) => !options.includes(value))]
}

interface ChoiceProps {
  id: string
  options: readonly string[]
  value: readonly string[]
  onChange: (next: string[]) => void
  disabled?: boolean
  invalid?: boolean
  /** The id of the field's label: the group is named by it. */
  labelledBy?: string
}

export function OwnMultiChoice({ id, options, value, onChange, disabled, invalid, labelledBy }: ChoiceProps) {
  const t = useTranslations("ownFields")
  const toggle = (option: string) => {
    const next = value.includes(option) ? value.filter((item) => item !== option) : [...value, option]
    // The field's order, whatever order they were pressed in.
    const all = shownOptions(options, value)
    onChange(all.filter((item) => next.includes(item)))
  }
  const all = shownOptions(options, value)
  return (
    <div>
      <div
        id={id}
        role="group"
        tabIndex={-1}
        aria-labelledby={labelledBy}
        data-own-multi
        className={cn(
          "flex min-h-10 flex-wrap gap-1.5 rounded-md border border-input bg-background p-1.5",
          invalid && "border-red-500",
          disabled && "opacity-60",
        )}
      >
        {all.length === 0 && <span className="px-1.5 py-1 text-sm text-muted-foreground">{t("multiNoOptions")}</span>}
        {all.map((option) => {
          const on = value.includes(option)
          const removed = !options.includes(option)
          return (
            <button
              key={option}
              type="button"
              disabled={disabled}
              aria-pressed={on}
              data-own-multi-option={option}
              onClick={() => toggle(option)}
              title={removed ? t("multiRemovedOption") : undefined}
              className={cn(
                "inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:cursor-not-allowed",
                on
                  ? "border-primary bg-primary/10 font-medium text-foreground"
                  : "border-border bg-background text-muted-foreground hover:border-primary/50 hover:text-foreground",
                removed && "line-through decoration-muted-foreground/60",
              )}
            >
              {on && <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />}
              {option}
            </button>
          )
        })}
      </div>
      <p className="mt-1 text-xs text-muted-foreground" data-own-multi-hint>
        {value.length > 0 ? t("multiChosen", { count: value.length }) : t("multiHint")}
      </p>
    </div>
  )
}

/** The chosen values as chips, for a list's cell or a card. */
export function OwnMultiChips({ value, max = 2 }: { value: readonly string[]; max?: number }) {
  if (value.length === 0) return <span className="text-muted-foreground">—</span>
  const shown = value.slice(0, max)
  return (
    <span className="inline-flex flex-wrap items-center gap-1" title={value.join(", ")}>
      {shown.map((item) => (
        <span key={item} className="max-w-[160px] truncate rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-foreground">{item}</span>
      ))}
      {value.length > shown.length && <span className="text-xs text-muted-foreground">+{value.length - shown.length}</span>}
    </span>
  )
}

/** A list's cell: the chips, and a press to change them — saved once, with «Yadda saxla». */
export function OwnMultiCell({ fieldName, label, options, value, onSave }: {
  fieldName: string
  label: string
  options: readonly string[]
  value: unknown
  /** `null` clears the field. */
  onSave: (next: string[] | null) => Promise<void>
}) {
  const t = useTranslations("ownFields")
  const tc = useTranslations("common")
  const stored = chosenOf(value)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<string[]>(stored)
  const [saving, setSaving] = useState(false)
  const changed = draft.length !== stored.length || draft.some((item, index) => item !== stored[index])

  const save = async () => {
    setSaving(true)
    // A failed save is shown and rolled back by the list; the cell only closes.
    try { await onSave(draft.length > 0 ? draft : null) } catch { /* handled upstream */ } finally {
      setSaving(false)
      setOpen(false)
    }
  }

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) setDraft(stored) }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-own-multi-cell={fieldName}
          aria-label={t("multiChangeOf", { label })}
          className="min-h-8 rounded-md px-1 py-0.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          onClick={(event) => event.stopPropagation()}
        >
          <OwnMultiChips value={stored} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-3 p-3" onClick={(event) => event.stopPropagation()}>
        <p className="text-sm font-semibold" id={`own-multi-cell-${fieldName}-label`}>{label}</p>
        <OwnMultiChoice
          id={`own-multi-cell-${fieldName}`}
          labelledBy={`own-multi-cell-${fieldName}-label`}
          options={options}
          value={draft}
          onChange={setDraft}
          disabled={saving}
        />
        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)} disabled={saving}>{tc("cancel")}</Button>
          <Button type="button" size="sm" onClick={() => void save()} disabled={saving || !changed} data-own-multi-save>
            {saving ? tc("saving") : tc("save")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
