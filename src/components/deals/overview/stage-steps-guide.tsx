"use client"

import { useTranslations } from "next-intl"
import { Check, Circle, Loader2 } from "lucide-react"
import type { StageStepState } from "@/lib/deals/stage-steps"

/**
 * «На этапе «Переговоры»» — the steps an administrator wrote for the stage the
 * deal stands on (src/lib/deals/stage-steps.ts). A step done by hand gets a box
 * to tick; a step done by a field ticks itself and offers to fill that field.
 * Steps advise: nothing here stops the deal from moving on.
 */
export function StageStepsGuide({
  stageLabel, steps, canTick, busyStepId, error, fieldLabel, onTick, onFill,
}: {
  stageLabel: string
  steps: StageStepState[]
  canTick: boolean
  busyStepId: string | null
  error: string
  fieldLabel: (field: string) => string
  onTick: (stepId: string, done: boolean) => void
  onFill: (field: string) => void
}) {
  const t = useTranslations("stageSteps")
  if (steps.length === 0) return null
  const done = steps.filter((step) => step.done).length
  const share = Math.round((done / steps.length) * 100)
  return (
    <section data-testid="deal-stage-steps" className="rounded-xl border border-border bg-card px-4 py-3.5 shadow-[0_1px_3px_rgba(0,0,0,0.05)] sm:px-[18px]">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h2 className="text-[15px] font-semibold">{t("onStage", { stage: stageLabel })}</h2>
        <span data-stage-steps-count className="text-[13px] text-muted-foreground">{t("doneOf", { done, total: steps.length })}</span>
      </div>
      <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={share} aria-valuemin={0} aria-valuemax={100} aria-label={t("doneOf", { done, total: steps.length })}>
        <div className="h-full rounded-full bg-emerald-600 transition-[width] dark:bg-emerald-500" style={{ width: `${share}%` }} />
      </div>
      <ul className="mt-3 grid gap-2">
        {steps.map((step) => (
          <li key={step.id} data-stage-step={step.id} data-done={step.done ? "true" : "false"} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            {step.field === null ? (
              <label className={`flex min-w-0 items-center gap-2 ${canTick ? "cursor-pointer" : ""}`}>
                <input
                  type="checkbox"
                  className="h-[18px] w-[18px] shrink-0 accent-emerald-600"
                  checked={step.done}
                  disabled={!canTick || busyStepId === step.id}
                  onChange={(event) => onTick(step.id, event.target.checked)}
                />
                <span className={step.done ? "text-muted-foreground line-through" : ""}>{step.text}</span>
                {busyStepId === step.id && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
              </label>
            ) : (
              <>
                {step.done
                  ? <Check className="h-[18px] w-[18px] shrink-0 text-emerald-600" aria-hidden />
                  : <Circle className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden />}
                <span className={step.done ? "text-muted-foreground line-through" : ""}>{step.text}</span>
                {step.done ? (
                  <span className="text-[13px] text-muted-foreground">{step.field === "quoteSent" ? t("quoteSentDone") : t("filled")}</span>
                ) : canTick ? (
                  <button
                    type="button"
                    data-stage-step-fill={step.field}
                    className="text-[13px] font-semibold text-primary underline underline-offset-2 hover:no-underline"
                    onClick={() => onFill(step.field as string)}
                  >
                    {step.field === "quoteSent" ? t("quoteSentOpen") : t("fill", { field: fieldLabel(step.field) })}
                  </button>
                ) : (
                  <span className="text-[13px] text-muted-foreground">{step.field === "quoteSent" ? t("quoteSentWaits") : t("waitsFor", { field: fieldLabel(step.field) })}</span>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mt-2 text-[13px] text-red-600 dark:text-red-400">{error}</p>}
      <p className="mt-2.5 text-[13px] text-muted-foreground">{t("advice")}</p>
    </section>
  )
}
