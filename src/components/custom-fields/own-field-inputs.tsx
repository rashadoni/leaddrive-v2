"use client"

/**
 * The organisation's own fields as inputs — one grid for the deal form and the
 * deal card (and, later, any other record). Each field says how it is filled:
 * a red star — the save is refused without it; a blue star — worth filling; a
 * lock — only an administrator changes it, and the line under the field says so
 * instead of leaving a greyed-out input to guess about.
 *
 * The draft is text (a checkbox — a boolean, «several values» — the chosen options);
 * what a value becomes on the server is decided by src/lib/custom-fields/own-fields.ts.
 */

import { Info, Lock } from "lucide-react"
import { Hint } from "@/components/hint"
import { useTranslations } from "next-intl"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { OwnMultiChoice, chosenOf } from "./own-multi-choice"
import {
  OWN_MULTI_TYPE,
  isEmptyOwnValue,
  requirementOf,
  type OwnFieldDef,
  type OwnFieldProblem,
  type OwnFieldValue,
} from "@/lib/custom-fields/own-fields"

export type OwnFieldDraft = Record<string, string | boolean | string[]>

/** Two drafts of one field say the same: the chosen options by their items. */
export function sameDraftValue(a: string | boolean | string[] | undefined, b: string | boolean | string[] | undefined): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    const x = Array.isArray(a) ? a : []
    const y = Array.isArray(b) ? b : []
    return x.length === y.length && x.every((item, index) => item === y[index])
  }
  return a === b
}

/** Stored values as the inputs hold them. */
export function ownFieldDraft(defs: readonly OwnFieldDef[], stored: unknown): OwnFieldDraft {
  const record = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}
  return Object.fromEntries(defs.map((def) => {
    const value = record[def.fieldName]
    if (def.fieldType === "boolean") return [def.fieldName, value === true]
    // A value saved while the field was one choice reads as one chosen option.
    if (def.fieldType === OWN_MULTI_TYPE) return [def.fieldName, chosenOf(value)]
    if (Array.isArray(value)) return [def.fieldName, chosenOf(value).length === 1 ? chosenOf(value)[0] : ""]
    return [def.fieldName, isEmptyOwnValue(value) ? "" : String(value)]
  }))
}

/**
 * What a save sends: every field the person may change, an empty one as `null`.
 * A locked field is left out for everyone but an administrator — it is not
 * theirs to send. A checkbox nobody ticked on a record that never had a value
 * stays unset rather than becoming «нет».
 */
export function ownFieldPatch(
  defs: readonly OwnFieldDef[],
  draft: OwnFieldDraft,
  stored: unknown,
  mayChangeLocked: boolean,
): Record<string, OwnFieldValue | null> {
  const record = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}
  const patch: Record<string, OwnFieldValue | null> = {}
  for (const def of defs) {
    if (def.adminOnly && !mayChangeLocked) continue
    const value = draft[def.fieldName]
    if (def.fieldType === "boolean") {
      if (value === true || typeof record[def.fieldName] === "boolean") patch[def.fieldName] = value === true
      continue
    }
    if (def.fieldType === OWN_MULTI_TYPE) {
      patch[def.fieldName] = Array.isArray(value) && value.length > 0 ? value : null
      continue
    }
    patch[def.fieldName] = typeof value === "string" && value.trim() !== "" ? value : null
  }
  return patch
}

/**
 * The «worth filling» fields this save leaves empty — what the form asks about before saving (owner,
 * 2026-12-06: Dynamics warned «Вы не заполнили "Прогнозируемую Маржу", без этого не сформируется
 * отчёт»). Only the fields this person may change; a checkbox is an answer either way, so it is never
 * «empty».
 */
export function emptyRecommendedFields(defs: readonly OwnFieldDef[], draft: OwnFieldDraft, mayChangeLocked: boolean): OwnFieldDef[] {
  return defs.filter((def) =>
    requirementOf(def) === "recommended"
    && def.fieldType !== "boolean"
    && (!def.adminOnly || mayChangeLocked)
    && isEmptyOwnValue(draft[def.fieldName]))
}

/** A refusal in the person's language. */
export function useOwnFieldProblemText(): (problem: OwnFieldProblem) => string {
  const t = useTranslations("ownFields")
  return (problem) => {
    switch (problem.code) {
      case "UNKNOWN_FIELD": return t("problemUnknown", { field: problem.field })
      case "FIELD_LOCKED": return t("problemLocked", { label: problem.label })
      case "REQUIRED_FIELD": return t("problemRequired", { label: problem.label })
      case "INVALID_VALUE":
        return problem.reason === "NOT_A_NUMBER" ? t("problemNumber", { label: problem.label })
          : problem.reason === "NOT_A_DATE" ? t("problemDate", { label: problem.label })
          : problem.reason === "NOT_AN_OPTION" ? t("problemOption", { label: problem.label })
          : problem.reason === "TOO_LONG" ? t("problemTooLong", { label: problem.label })
          : t("problemValue", { label: problem.label })
    }
  }
}

/** The star (or nothing) after a field's name, with its meaning for a screen reader. */
export function OwnFieldMark({ def }: { def: Pick<OwnFieldDef, "isRequired" | "isRecommended"> }) {
  const t = useTranslations("ownFields")
  const level = requirementOf(def)
  if (level === "optional") return null
  return (
    <span
      className={cn("ml-0.5 font-semibold", level === "required" ? "text-red-600" : "text-blue-600")}
      title={level === "required" ? t("required") : t("recommended")}
      aria-label={level === "required" ? t("required") : t("recommended")}
    >
      *
    </span>
  )
}

/**
 * ⓘ beside a field: the administrator's «Зачем это поле», under the cursor and on keyboard focus.
 * Nothing at all when the field has no such sentence.
 */
export function OwnFieldWhy({ def }: { def: Pick<OwnFieldDef, "description" | "fieldLabel"> }) {
  const text = def.description?.trim()
  if (!text) return null
  return (
    <Hint text={text}>
      <span tabIndex={0} role="img" aria-label={text} data-own-field-why className="inline-flex cursor-help items-center text-muted-foreground/70 hover:text-muted-foreground">
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </span>
    </Hint>
  )
}

interface Props {
  defs: readonly OwnFieldDef[]
  draft: OwnFieldDraft
  onChange: (field: string, value: string | boolean | string[]) => void
  /** The person is an administrator: locked fields are theirs to change. */
  mayChangeLocked: boolean
  disabled?: boolean
  /** The field a refusal named — drawn in red. */
  problemField?: string | null
  /** Distinguishes two grids on one page (the form over the card). */
  idPrefix: string
}

export function OwnFieldInputs({ defs, draft, onChange, mayChangeLocked, disabled, problemField, idPrefix }: Props) {
  const t = useTranslations("ownFields")
  const has = {
    required: defs.some((def) => def.isRequired),
    recommended: defs.some((def) => def.isRecommended && !def.isRequired),
    locked: defs.some((def) => def.adminOnly),
  }

  return (
    <div className="space-y-3" data-own-fields>
      <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2">
        {defs.map((def) => {
          const id = `${idPrefix}-${def.fieldName}`
          const locked = def.adminOnly && !mayChangeLocked
          const off = disabled || locked
          const value = draft[def.fieldName]
          const text = typeof value === "string" ? value : ""
          const wrong = problemField === def.fieldName
          const ring = wrong ? "border-red-500 focus-visible:ring-red-500/30" : ""
          return (
            <div
              key={def.id}
              // A long text and a row of options take the whole width: two products side by side wrap less.
              className={cn((def.fieldType === "textarea" || def.fieldType === OWN_MULTI_TYPE) && "sm:col-span-2")}
              data-own-field={def.fieldName}
              data-locked={locked ? "true" : undefined}
            >
              {def.fieldType === "boolean" ? (
                <label htmlFor={id} className={cn("flex min-h-10 items-center gap-2 text-sm", off ? "cursor-not-allowed text-muted-foreground" : "cursor-pointer")}>
                  <input
                    id={id}
                    type="checkbox"
                    className="h-4 w-4 rounded"
                    checked={value === true}
                    disabled={off}
                    onChange={(event) => onChange(def.fieldName, event.target.checked)}
                  />
                  <span className="font-medium">{def.fieldLabel}<OwnFieldMark def={def} /></span>
                  {def.adminOnly && <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />}
                  <OwnFieldWhy def={def} />
                </label>
              ) : (
                <>
                  <Label htmlFor={id} id={`${id}-label`} className="flex items-center gap-1">
                    <span>{def.fieldLabel}<OwnFieldMark def={def} /></span>
                    {def.adminOnly && <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />}
                    <OwnFieldWhy def={def} />
                  </Label>
                  {def.fieldType === OWN_MULTI_TYPE ? (
                    <OwnMultiChoice
                      id={id}
                      labelledBy={`${id}-label`}
                      options={def.options}
                      value={Array.isArray(value) ? value : chosenOf(value)}
                      disabled={off}
                      invalid={wrong}
                      onChange={(next) => onChange(def.fieldName, next)}
                    />
                  ) : def.fieldType === "select" ? (
                    <Select id={id} value={text} disabled={off} className={ring} onChange={(event) => onChange(def.fieldName, event.target.value)}>
                      <option value="">{t("notChosen")}</option>
                      {/* A value saved before the option was removed stays selectable, or the select would show another one. */}
                      {text && !def.options.includes(text) && <option value={text}>{text}</option>}
                      {def.options.map((option) => <option key={option} value={option}>{option}</option>)}
                    </Select>
                  ) : def.fieldType === "textarea" ? (
                    <Textarea id={id} rows={3} value={text} disabled={off} className={ring} onChange={(event) => onChange(def.fieldName, event.target.value)} />
                  ) : (
                    <Input
                      id={id}
                      type={def.fieldType === "number" ? "number" : def.fieldType === "date" ? "date" : "text"}
                      step={def.fieldType === "number" ? "any" : undefined}
                      value={text}
                      disabled={off}
                      className={ring}
                      onChange={(event) => onChange(def.fieldName, event.target.value)}
                    />
                  )}
                </>
              )}
              {locked && <p className="mt-1 text-xs text-muted-foreground">{t("lockedWhy")}</p>}
            </div>
          )
        })}
      </div>
      {(has.required || has.recommended || has.locked) && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {has.required && <span><span className="font-semibold text-red-600">*</span> {t("legendRequired")}</span>}
          {has.recommended && <span><span className="font-semibold text-blue-600">*</span> {t("legendRecommended")}</span>}
          {has.locked && <span className="inline-flex items-center gap-1"><Lock className="h-3 w-3" aria-hidden="true" /> {t("legendLocked")}</span>}
        </p>
      )}
    </div>
  )
}
