"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { ArrowDown, ArrowUp, Loader2, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  STAGE_STEP_OWN_PREFIX, STAGE_STEP_STANDARD_FIELDS, STAGE_STEP_TEXT_MAX, STAGE_STEPS_MAX,
  readStageSteps, type StageStep, type StageStepsProblem,
} from "@/lib/deals/stage-steps"

export interface StepFieldOption { value: string; label: string }

/** The standard fields first, then the organisation's own fields, as the step chooser offers them. */
export function useStepFieldOptions(ownFields: readonly { fieldName: string; fieldLabel: string }[]): StepFieldOption[] {
  const t = useTranslations("stageSteps")
  return [
    ...STAGE_STEP_STANDARD_FIELDS.map((field) => ({ value: field, label: t(`field_${field}`) })),
    ...ownFields.map((field) => ({ value: `${STAGE_STEP_OWN_PREFIX}${field.fieldName}`, label: field.fieldLabel })),
  ]
}

/**
 * «Шаги этапа» in Settings → Pipelines (src/lib/deals/stage-steps.ts). Each change
 * is saved at once, like the stage's rules beside it; the whole list goes, ids
 * kept, so a deal's tick stays with its step.
 */
export function StageStepsEditor({
  stageId, initial, fieldOptions, headers, onSaved,
}: {
  stageId: string
  initial: unknown
  fieldOptions: StepFieldOption[]
  headers: Record<string, string>
  onSaved?: (steps: StageStep[]) => void
}) {
  const t = useTranslations("stageSteps")
  const [steps, setSteps] = useState<StageStep[]>(() => readStageSteps(initial))
  const [text, setText] = useState("")
  const [field, setField] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const labelOf = (value: string) => fieldOptions.find((option) => option.value === value)?.label ?? value
  const problemText = (problem: StageStepsProblem | undefined): string => {
    switch (problem?.code) {
      case "TOO_MANY": return t("problemTooMany", { max: problem.max })
      case "TEXT_EMPTY": return t("problemEmpty")
      case "TEXT_TOO_LONG": return t("problemTooLong", { max: problem.max })
      case "UNKNOWN_FIELD": return t("problemField")
      default: return t("saveFailed")
    }
  }

  const save = async (next: StageStep[]): Promise<boolean> => {
    setBusy(true)
    setError("")
    try {
      const res = await fetch(`/api/v1/pipeline-stages/${stageId}/steps`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ steps: next.map(({ id, text: stepText, field: stepField }) => ({ id: id || undefined, text: stepText, field: stepField })) }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) { setError(problemText(json?.stepsProblem)); return false }
      const saved = readStageSteps(json?.data?.steps)
      setSteps(saved)
      onSaved?.(saved)
      return true
    } catch {
      setError(t("saveFailed"))
      return false
    } finally { setBusy(false) }
  }

  const add = async () => {
    const value = text.trim()
    if (!value || steps.length >= STAGE_STEPS_MAX) return
    if (await save([...steps, { id: "", text: value, field: field || null }])) { setText(""); setField("") }
  }
  const remove = (index: number) => void save(steps.filter((_, at) => at !== index))
  const move = (index: number, step: -1 | 1) => {
    const to = index + step
    if (to < 0 || to >= steps.length) return
    const next = [...steps]
    ;[next[index], next[to]] = [next[to], next[index]]
    void save(next)
  }
  const full = steps.length >= STAGE_STEPS_MAX

  return (
    <div data-testid="stage-steps-editor" className="space-y-2">
      <p className="text-xs font-semibold">
        {t("title")} <span className="font-normal text-muted-foreground">— {t("titleHint")}</span>
      </p>
      {steps.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("none")}</p>
      ) : (
        <ol className="space-y-1.5">
          {steps.map((step, index) => (
            <li key={step.id} data-step-row={step.id} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg border border-border bg-muted/30 px-2.5 py-2">
              <span className="w-4 text-xs text-muted-foreground">{index + 1}.</span>
              <span className="min-w-0 flex-1 basis-[200px] text-xs font-medium">{step.text}</span>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${step.field ? "bg-sky-50 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300" : "bg-muted text-muted-foreground"}`}>
                {step.field === "quoteSent" ? t("kindQuoteSent") : step.field ? t("kindField", { field: labelOf(step.field) }) : t("kindTick")}
              </span>
              <span className="flex items-center gap-1">
                <Button variant="ghost" size="icon" className="h-7 w-7" disabled={busy || index === 0} aria-label={t("moveUp")} onClick={() => move(index, -1)}><ArrowUp className="h-3.5 w-3.5" /></Button>
                <Button variant="ghost" size="icon" className="h-7 w-7" disabled={busy || index === steps.length - 1} aria-label={t("moveDown")} onClick={() => move(index, 1)}><ArrowDown className="h-3.5 w-3.5" /></Button>
                <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={busy} onClick={() => remove(index)}>{t("remove")}</Button>
              </span>
            </li>
          ))}
        </ol>
      )}
      {full ? (
        <p className="text-xs text-muted-foreground">{t("full", { max: STAGE_STEPS_MAX })}</p>
      ) : (
        <div className="grid gap-2 rounded-lg border border-dashed border-border p-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
          <label className="grid gap-1">
            <span className="text-[10px] font-medium text-muted-foreground">{t("whatToDo")}</span>
            <input
              id={`stage-step-text-${stageId}`}
              value={text}
              maxLength={STAGE_STEP_TEXT_MAX}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void add() } }}
              placeholder={t("whatToDoPlaceholder")}
              className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs"
            />
          </label>
          <label className="grid gap-1">
            <span className="text-[10px] font-medium text-muted-foreground">{t("howDone")}</span>
            <select
              id={`stage-step-field-${stageId}`}
              value={field}
              onChange={(event) => setField(event.target.value)}
              className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs"
            >
              <option value="">{t("kindTickOption")}</option>
              {fieldOptions.map((option) => <option key={option.value} value={option.value}>{option.value === "quoteSent" ? t("kindQuoteSent") : t("kindFieldOption", { field: option.label })}</option>)}
            </select>
          </label>
          <Button variant="outline" size="sm" className="h-8 gap-1" disabled={busy || !text.trim()} onClick={() => void add()}>
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
            {t("add")}
          </Button>
        </div>
      )}
      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  )
}
