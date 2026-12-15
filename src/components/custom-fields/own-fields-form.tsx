"use client"

/**
 * The organisation's own fields inside a record's form (companies since 2026-12-13; the deal
 * form keeps its own older wiring of the same pieces). The form calls `check()` before it
 * sends anything: the same rule the server applies names a missing required field without a
 * round trip, and an empty «желательно заполнить» one is asked about once, in the form's
 * footer (`OwnFieldsWorthButtons`), before the save goes out.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import { TriangleAlert } from "lucide-react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import {
  applyOwnFieldPatch, ownFieldDefaults, type OwnFieldDef, type OwnFieldProblem, type OwnFieldValue,
} from "@/lib/custom-fields/own-fields"
import {
  OwnFieldInputs, emptyRecommendedFields, ownFieldDraft, ownFieldPatch, sameDraftValue, useOwnFieldProblemText, type OwnFieldDraft,
} from "./own-field-inputs"
import { NO_OWN_FIELDS, readOwnFieldsAccess, type OwnFieldsAccess } from "./own-fields-panel"

export type OwnFieldsCheck =
  /** Send the form; `customFields` — absent when the person may not write own fields or there are none. */
  | { go: true; customFields?: Record<string, OwnFieldValue | null> }
  /** Do not send: `error` in the person's language, or nothing when an empty field is being asked about. */
  | { go: false; error?: string }

export function useOwnFieldsForm({ open, api, recordId, stored, orgId, idPrefix }: {
  open: boolean
  /** The record's API: its own fields are read from `<api>/own-fields`. */
  api: string
  /** The edited record; absent — a new one, which starts with the fields' defaults. */
  recordId?: string
  stored: unknown
  orgId?: string
  idPrefix: string
}) {
  const problemText = useOwnFieldProblemText()
  const [access, setAccess] = useState<OwnFieldsAccess>(NO_OWN_FIELDS)
  const [draft, setDraft] = useState<OwnFieldDraft>({})
  const [problemField, setProblemField] = useState<string | null>(null)
  const [worth, setWorth] = useState<OwnFieldDef[]>([])

  const read = useCallback(() => fetch(`${api}/own-fields`, { headers: orgId ? { "x-organization-id": orgId } : {} as Record<string, string> })
    .then((response) => response.json())
    .then(readOwnFieldsAccess), [api, orgId])

  useEffect(() => {
    if (!open) return
    let alive = true
    setAccess(NO_OWN_FIELDS)
    setDraft({})
    setProblemField(null)
    setWorth([])
    read()
      .then((next) => {
        if (!alive) return
        setAccess(next)
        setDraft(ownFieldDraft(next.fields, recordId ? stored : ownFieldDefaults(next.fields)))
      })
      .catch(() => { /* no own fields shown; the record's other fields still save */ })
    return () => { alive = false }
  }, [open, read, recordId, stored])

  /** Reads the fields again after one was added from the form, keeping what is already typed. */
  const reload = useCallback(async () => {
    const next = await read()
    setAccess(next)
    setDraft((current) => ({ ...ownFieldDraft(next.fields, recordId ? stored : ownFieldDefaults(next.fields)), ...current }))
  }, [read, recordId, stored])

  /** Whether anything differs from what the form opened with. */
  const touched = useMemo(() => {
    const first = ownFieldDraft(access.fields, recordId ? stored : ownFieldDefaults(access.fields))
    return access.fields.some((def) => draft[def.fieldName] !== undefined && !sameDraftValue(draft[def.fieldName], first[def.fieldName]))
  }, [access.fields, draft, recordId, stored])

  const change = useCallback((field: string, value: string | boolean | string[]) => {
    setDraft((current) => ({ ...current, [field]: value }))
    setWorth([])
  }, [])

  /** `skipWorth` — the person already answered «Сохранить так». */
  const check = (skipWorth = false): OwnFieldsCheck => {
    setProblemField(null)
    setWorth([])
    if (!access.editable || access.fields.length === 0) return { go: true }
    const patch = ownFieldPatch(access.fields, draft, stored, access.mayChangeLocked)
    const result = applyOwnFieldPatch({
      defs: access.fields,
      existing: recordId && stored && typeof stored === "object" ? stored as Record<string, unknown> : {},
      patch,
      mayChangeLocked: access.mayChangeLocked,
      requireAll: !recordId,
    })
    if (!result.ok) return { go: false, error: refused(result.problem) }
    const empty = skipWorth ? [] : emptyRecommendedFields(access.fields, draft, access.mayChangeLocked)
    if (empty.length > 0) {
      setWorth(empty)
      return { go: false }
    }
    return { go: true, customFields: patch }
  }

  /** The server's refusal: marks the field and says it in the person's language. */
  const refused = (problem: OwnFieldProblem): string => {
    setProblemField("field" in problem ? problem.field : null)
    return problemText(problem)
  }

  return { ...access, draft, change, check, refused, reload, touched, problemField, worth, clearWorth: () => setWorth([]), idPrefix }
}

export type OwnFieldsForm = ReturnType<typeof useOwnFieldsForm>

/** The block itself, at the end of the form. Nothing while the organisation has no own fields. */
export function OwnFieldsFormBlock({ form, disabled }: { form: OwnFieldsForm; disabled: boolean }) {
  const t = useTranslations("ownFields")
  if (form.fields.length === 0) return null
  const heading = `${form.idPrefix}-heading`
  return (
    <div role="group" aria-labelledby={heading} className="space-y-3 border-t border-border pt-4" data-own-fields-form>
      <p id={heading} className="text-sm font-semibold">{t("formHeading")}</p>
      <OwnFieldInputs
        defs={form.fields}
        draft={form.draft}
        onChange={form.change}
        mayChangeLocked={form.mayChangeLocked}
        disabled={disabled || !form.editable}
        problemField={form.problemField}
        idPrefix={form.idPrefix}
      />
    </div>
  )
}

/** Which «желательно заполнить» fields are empty, at the top of the form. */
export function OwnFieldsWorthNotice({ form }: { form: OwnFieldsForm }) {
  const t = useTranslations("ownFields")
  if (form.worth.length === 0) return null
  return (
    <div role="alert" data-own-worth-warning className="mb-4 flex gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-3 text-sm text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <ul className="min-w-0 space-y-1">
        {form.worth.map((def) => (
          <li key={def.id}>
            <span className="font-semibold">{t("worthEmpty", { field: def.fieldLabel })}</span>{" "}
            {def.description?.trim() || t("worthEmptyWhy")}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The footer while that is being asked: save as it is, or go and fill the first one. */
export function OwnFieldsWorthButtons({ form, disabled, onSave }: { form: OwnFieldsForm; disabled: boolean; onSave: () => void }) {
  const t = useTranslations("ownFields")
  return (
    <>
      <Button type="button" variant="outline" disabled={disabled} data-own-worth-save onClick={onSave}>{t("worthSaveAnyway")}</Button>
      <Button
        type="button"
        data-own-worth-fill
        onClick={() => {
          const first = form.worth[0]
          form.clearWorth()
          if (first) document.getElementById(`${form.idPrefix}-${first.fieldName}`)?.focus()
        }}
      >
        {t("worthFill")}
      </Button>
    </>
  )
}
