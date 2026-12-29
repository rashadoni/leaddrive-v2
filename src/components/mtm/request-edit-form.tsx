"use client"

import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Building2, Check, Loader2, X } from "lucide-react"
import { Button } from "@/components/ui/button"

export type RequestEditField = {
  key: string
  label: string
  value: string | null
  required?: boolean
  multiline?: boolean
  /** A choice of fixed values instead of free text. */
  options?: Array<{ value: string; label: string }>
  /** A clinic of the base can be picked; the picked one's id goes as `clinicCustomerId`. */
  clinicPicker?: boolean
}

export type RequestEditSaveResult = { ok: true } | { ok: false; field?: string | null; message: string }

/**
 * «Düzəliş et» inside a request card (Zeytun via the owner, 2026-12-29): the agent's words in fields, «Yadda saxla»
 * writes them into the request, and the approval then makes exactly that. Only what changed is sent.
 */
export function RequestEditForm({ fields, onSave, onCancel, testId }: {
  fields: RequestEditField[]
  onSave: (changed: Record<string, string | null>) => Promise<RequestEditSaveResult>
  onCancel: () => void
  testId: string
}) {
  const t = useTranslations("mtmRequestEdit")
  const initial = Object.fromEntries(fields.map((field) => [field.key, field.value ?? ""]))
  const [values, setValues] = useState<Record<string, string>>(initial)
  const [clinicId, setClinicId] = useState<string | null | undefined>(undefined)
  const [suggestions, setSuggestions] = useState<Array<{ id: string; name: string; address: string | null }>>([])
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<{ field?: string | null; message: string } | null>(null)
  const clinicField = fields.find((field) => field.clinicPicker)
  const clinicQuery = clinicField ? values[clinicField.key] : ""

  // Clinics of the base by the typed name, so a doctor goes to the clinic that exists rather than a second card of it.
  const searching = Boolean(clinicField) && !clinicId && (clinicQuery ?? "").trim().length >= 2 && clinicQuery !== clinicField?.value
  useEffect(() => {
    if (!searching) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void fetch(`/api/v1/mtm/organizations?search=${encodeURIComponent((clinicQuery ?? "").trim())}&limit=6`, { headers: { Accept: "application/json" }, signal: controller.signal })
        .then((response) => response.json())
        .then((body) => {
          const rows = Array.isArray(body?.data?.organizations) ? body.data.organizations as Array<{ id: string; name: string; address?: string | null }> : []
          setSuggestions(rows.map((row) => ({ id: row.id, name: row.name, address: row.address ?? null })))
        })
        .catch(() => setSuggestions([]))
    }, 300)
    return () => { clearTimeout(timer); controller.abort() }
  }, [searching, clinicQuery])

  const changed = () => {
    const out: Record<string, string | null> = {}
    for (const field of fields) {
      const value = values[field.key].trim()
      if (value !== (field.value ?? "").trim()) out[field.key] = value === "" ? null : value
    }
    if (clinicId !== undefined) out.clinicCustomerId = clinicId
    return out
  }
  const missing = fields.find((field) => field.required && !values[field.key].trim())

  const save = async () => {
    if (missing) { setProblem({ field: missing.key, message: t("required") }); return }
    const body = changed()
    if (Object.keys(body).length === 0) { onCancel(); return }
    setSaving(true)
    setProblem(null)
    const result = await onSave(body)
    setSaving(false)
    if (!result.ok) setProblem({ field: result.field, message: result.message })
  }

  const inputClass = (key: string) => `w-full rounded-md border bg-background px-3 py-2 text-sm ${problem?.field === key ? "border-red-500" : "border-input"}`
  return (
    <div data-testid={testId} className="mt-3 rounded-md border border-border p-3">
      <p className="text-sm font-semibold">{t("title")}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{t("hint")}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {fields.map((field) => (
          <label key={field.key} className={`grid gap-1 text-sm ${field.multiline || field.clinicPicker ? "sm:col-span-2" : ""}`}>
            <span className="text-xs font-medium text-muted-foreground">{field.label}{field.required ? " *" : ""}</span>
            {field.options ? (
              <select className={inputClass(field.key)} value={values[field.key]} data-testid={`${testId}-${field.key}`}
                onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}>
                {field.required ? null : <option value="">—</option>}
                {field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            ) : field.multiline ? (
              <textarea className={inputClass(field.key)} rows={2} value={values[field.key]} data-testid={`${testId}-${field.key}`}
                onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))} />
            ) : (
              <input className={inputClass(field.key)} value={values[field.key]} data-testid={`${testId}-${field.key}`}
                onChange={(event) => {
                  const value = event.target.value
                  setValues((current) => ({ ...current, [field.key]: value }))
                  // A typed name is not the clinic picked a moment ago.
                  if (field.clinicPicker && clinicId) setClinicId(null)
                }} />
            )}
            {field.clinicPicker && clinicId ? <span className="text-xs text-emerald-700 dark:text-emerald-300">{t("clinicPicked")}</span> : null}
            {field.clinicPicker && searching && suggestions.length > 0 ? (
              <span className="grid gap-1" data-testid={`${testId}-clinics`}>
                <span className="text-xs text-muted-foreground">{t("clinicsInBase")}</span>
                {suggestions.map((clinic) => (
                  <button key={clinic.id} type="button" className="flex min-h-9 items-center gap-2 rounded-md border border-border px-2 text-left text-sm hover:border-primary/50"
                    onClick={() => { setValues((current) => ({ ...current, [field.key]: clinic.name })); setClinicId(clinic.id); setSuggestions([]) }}>
                    <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 truncate">{clinic.name}{clinic.address ? <span className="text-muted-foreground"> · {clinic.address}</span> : null}</span>
                  </button>
                ))}
              </span>
            ) : null}
            {problem?.field === field.key ? <span className="text-xs text-red-700 dark:text-red-300">{problem.message}</span> : null}
          </label>
        ))}
      </div>
      {problem && !fields.some((field) => field.key === problem.field) ? <p className="mt-2 text-sm text-red-700 dark:text-red-300" data-testid={`${testId}-problem`}>{problem.message}</p> : null}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}><X className="mr-1 h-4 w-4" />{t("cancel")}</Button>
        <Button type="button" onClick={() => void save()} disabled={saving} data-testid={`${testId}-save`}>
          {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Check className="mr-1 h-4 w-4" />}{t("save")}
        </Button>
      </div>
    </div>
  )
}

/** The words a refusal of `review-edit` is said with. */
export function requestEditRefusal(t: (key: string) => string, code: unknown, fallback: string): string {
  switch (code) {
    case "MTM_REQUEST_EDIT_STALE": return t("stale")
    case "MTM_REQUEST_EDIT_DECIDED": return t("decided")
    case "MTM_REQUEST_EDIT_CLINIC": return t("clinicGone")
    case "MTM_REQUEST_EDIT_FIELD": return t("fieldRefused")
    case "MTM_SELF_REVIEW_DENIED": return t("own")
    default: return fallback
  }
}

/** Sends a correction and says what came of it. */
export async function sendRequestEdit(url: string, body: Record<string, unknown>, t: (key: string) => string): Promise<RequestEditSaveResult> {
  try {
    const response = await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const answer = await response.json().catch(() => null)
    if (response.ok && answer?.success) return { ok: true }
    return { ok: false, field: typeof answer?.field === "string" ? answer.field : null, message: requestEditRefusal(t, answer?.code, t("failed")) }
  } catch {
    return { ok: false, message: t("failed") }
  }
}
