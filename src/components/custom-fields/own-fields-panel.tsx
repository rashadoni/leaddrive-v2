"use client"

/**
 * «Свои поля» on a record's card: the organisation's own fields as facts, and —
 * on «Изменить поля» — the same block as inputs, in place (no window over the
 * card). A field waiting for a value says which kind it is: a required one in
 * red, a recommended one in blue; a locked one carries its lock.
 *
 * The owner of the card hands it the fields, the stored values and a `save`
 * that returns the server's refusal; `record` only picks the words.
 */

import { useState } from "react"
import Link from "next/link"
import { Lock, Pencil, Plus, Settings2 } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { formatDate } from "@/lib/format-date"
import {
  isEmptyOwnValue,
  readOwnFieldValues,
  requirementOf,
  type OwnFieldDef,
  type OwnFieldProblem,
  type OwnFieldValue,
} from "@/lib/custom-fields/own-fields"
import {
  OwnFieldInputs,
  OwnFieldWhy,
  OwnFieldMark,
  ownFieldDraft,
  ownFieldPatch,
  useOwnFieldProblemText,
  type OwnFieldDraft,
} from "./own-field-inputs"
import { OwnMultiChips } from "./own-multi-choice"

/** What the page that owns the card read from `/own-fields`. */
export interface OwnFieldsAccess {
  fields: OwnFieldDef[]
  /** The role may edit the block at all (Field permissions). */
  editable: boolean
  /** An administrator: locked fields are theirs to change. */
  mayChangeLocked: boolean
  /** May add and change fields in Settings. */
  mayDefine: boolean
}

export const NO_OWN_FIELDS: OwnFieldsAccess = { fields: [], editable: false, mayChangeLocked: false, mayDefine: false }

/** The `/own-fields` answer, whatever came back: anything unexpected is «no fields». */
export function readOwnFieldsAccess(json: unknown): OwnFieldsAccess {
  const data = (json as { data?: Partial<OwnFieldsAccess> } | null)?.data
  if (!data || !Array.isArray(data.fields)) return NO_OWN_FIELDS
  return {
    fields: data.fields,
    editable: data.editable === true,
    mayChangeLocked: data.mayChangeLocked === true,
    mayDefine: data.mayDefine === true,
  }
}

export type OwnFieldsSaveResult = { ok: true } | { ok: false; problem?: OwnFieldProblem | null; message?: string }

/** The answer of a record's PUT as the panel and the form read it. */
export async function readOwnFieldsSave(response: Response): Promise<OwnFieldsSaveResult> {
  if (response.ok) return { ok: true }
  const json = await response.json().catch(() => null) as { ownField?: OwnFieldProblem; message?: string; error?: string } | null
  return { ok: false, problem: json?.ownField ?? null, message: json?.message || json?.error }
}

/** A stored value as a person reads it. */
export function useOwnValueText(): (def: Pick<OwnFieldDef, "fieldType">, value: OwnFieldValue | null) => string | null {
  const t = useTranslations("ownFields")
  const locale = useLocale()
  return (def, value) => {
    if (isEmptyOwnValue(value)) return null
    if (typeof value === "boolean") return value ? t("yes") : t("no")
    if (def.fieldType === "date" && typeof value === "string") {
      // A calendar day, shown as that day wherever the reader is.
      return formatDate(`${value}T00:00:00Z`, locale, { timeZone: "UTC" }) || value
    }
    if (typeof value === "number") return new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(value)
    // Several values — «Visitor Analytics, CRM».
    if (Array.isArray(value)) return value.join(", ")
    return String(value)
  }
}

/** Whose card it is: what an empty block says, and where its fields are set up. */
const OF_RECORD = {
  deal: { emptyTitle: "emptyTitle", emptyAdmin: "emptyAdmin", settings: "/settings/sales-fields" },
  company: { emptyTitle: "emptyTitleCompany", emptyAdmin: "emptyAdminCompany", settings: "/settings/custom-fields" },
  contact: { emptyTitle: "emptyTitleContact", emptyAdmin: "emptyAdminContact", settings: "/settings/custom-fields" },
  lead: { emptyTitle: "emptyTitleLead", emptyAdmin: "emptyAdminLead", settings: "/settings/sales-fields" },
} as const

interface Props extends OwnFieldsAccess {
  /** The kind of record; a deal's card asked nothing before there were others. */
  record?: keyof typeof OF_RECORD
  /** The record's stored `customFields`. */
  values: unknown
  /** The person may change this record at all. */
  canWrite: boolean
  save: (patch: Record<string, OwnFieldValue | null>) => Promise<OwnFieldsSaveResult>
  onSaved: () => void
  idPrefix: string
}

export function OwnFieldsPanel({ record = "deal", fields, editable, mayChangeLocked, mayDefine, values, canWrite, save, onSaved, idPrefix }: Props) {
  const t = useTranslations("ownFields")
  const tc = useTranslations("common")
  const valueText = useOwnValueText()
  const problemText = useOwnFieldProblemText()
  const of = OF_RECORD[record]
  const [draft, setDraft] = useState<OwnFieldDraft | null>(null)
  const [saving, setSaving] = useState(false)
  const [refusal, setRefusal] = useState<{ field: string | null; text: string } | null>(null)

  if (fields.length === 0) {
    return (
      <div className="space-y-3 rounded-lg border border-dashed border-border px-4 py-6 text-sm" data-own-fields-empty>
        <p className="font-medium">{t(of.emptyTitle)}</p>
        <p className="text-muted-foreground">{mayDefine ? t(of.emptyAdmin) : t("emptyOther")}</p>
        {mayDefine && (
          <Button asChild size="sm" className="gap-1.5">
            <Link href={of.settings}><Plus className="h-4 w-4" />{t("createField")}</Link>
          </Button>
        )}
      </div>
    )
  }

  const stored = readOwnFieldValues(fields, values)
  const mayEdit = canWrite && editable && fields.some((def) => !def.adminOnly || mayChangeLocked)

  const submit = async () => {
    if (!draft) return
    setSaving(true)
    setRefusal(null)
    try {
      const result = await save(ownFieldPatch(fields, draft, values, mayChangeLocked))
      if (result.ok) {
        setDraft(null)
        onSaved()
        return
      }
      setRefusal({
        field: result.problem && "field" in result.problem ? result.problem.field : null,
        text: result.problem ? problemText(result.problem) : result.message || tc("error"),
      })
    } catch {
      setRefusal({ field: null, text: tc("error") })
    } finally {
      setSaving(false)
    }
  }

  if (draft) {
    return (
      <form
        className="space-y-4"
        data-own-fields-edit
        onSubmit={(event) => { event.preventDefault(); void submit() }}
      >
        <OwnFieldInputs
          defs={fields}
          draft={draft}
          onChange={(field, value) => setDraft((current) => (current ? { ...current, [field]: value } : current))}
          mayChangeLocked={mayChangeLocked}
          disabled={saving}
          problemField={refusal?.field}
          idPrefix={idPrefix}
        />
        {refusal && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">{refusal.text}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={saving}>{saving ? tc("saving") : t("save")}</Button>
          <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => { setDraft(null); setRefusal(null) }}>{tc("cancel")}</Button>
        </div>
      </form>
    )
  }

  return (
    <div className="space-y-3" data-own-fields-view>
      <dl className="grid gap-x-8 md:grid-cols-2">
        {fields.map((def) => {
          const text = valueText(def, stored[def.fieldName])
          const chosen = stored[def.fieldName]
          const level = requirementOf(def)
          return (
            <div
              key={def.id}
              data-own-field={def.fieldName}
              className={cn("flex justify-between gap-4 border-b border-border py-2.5 text-sm", (def.fieldType === "textarea" || Array.isArray(chosen)) && "md:col-span-2")}
            >
              <dt className="flex shrink-0 items-center gap-1 text-muted-foreground">
                <span>{def.fieldLabel}<OwnFieldMark def={def} /></span>
                {def.adminOnly && <span title={t("legendLocked")}><Lock className="h-3.5 w-3.5" aria-label={t("legendLocked")} /></span>}
                <OwnFieldWhy def={def} />
              </dt>
              <dd
                className={cn(
                  "min-w-0 text-right",
                  def.fieldType === "textarea" ? "whitespace-pre-wrap" : Array.isArray(chosen) ? "" : "truncate",
                  text ? "font-medium" : level === "required" ? "text-red-600" : level === "recommended" ? "text-blue-600" : "text-muted-foreground",
                )}
              >
                {Array.isArray(chosen) && chosen.length > 0
                  ? <OwnMultiChips value={chosen} max={8} />
                  : text ?? (level === "required" ? t("needsValue") : level === "recommended" ? t("worthFilling") : t("notSet"))}
              </dd>
            </div>
          )
        })}
      </dl>
      {(mayEdit || mayDefine) && (
        <div className="flex flex-wrap gap-2">
          {mayEdit && (
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { setRefusal(null); setDraft(ownFieldDraft(fields, values)) }}>
              <Pencil className="h-4 w-4" />{t("edit")}
            </Button>
          )}
          {mayDefine && (
            <Button asChild size="sm" variant="ghost" className="gap-1.5">
              <Link href={of.settings}><Settings2 className="h-4 w-4" />{t("configure")}</Link>
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
