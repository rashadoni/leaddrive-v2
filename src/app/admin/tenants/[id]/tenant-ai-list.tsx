"use client"

import { useTranslations } from "next-intl"
import type { TenantModuleSelection } from "@/lib/admin-sidebar-catalog"
import { TENANT_AI_ASSISTANT, TENANT_AI_CONNECT, TENANT_AI_SCENARIOS, type TenantAiMode, type TenantAiState } from "@/lib/tenant-ai-access"
import { TenantSwitch } from "./tenant-switch"

const CHOSEN: Record<TenantAiMode, string> = {
  off: "peer-checked:bg-foreground peer-checked:text-background",
  suggest: "peer-checked:bg-amber-700 peer-checked:text-white",
  auto: "peer-checked:bg-green-700 peer-checked:text-white",
}

/** «Что ИИ делает сам»: one choice of three per scenario; what only informs people has the ordinary switch. */
export function TenantAiList({ ai, selection, moduleName, words, onChange }: {
  ai: TenantAiState
  selection: TenantModuleSelection
  moduleName: (id: string) => string
  words: { on: string; off: string }
  onChange: (id: string, title: string, mode: TenantAiMode) => void
}) {
  const t = useTranslations("admin.aiCard")
  const actions = TENANT_AI_SCENARIOS.filter((scenario) => scenario.suggest)
  const reports = TENANT_AI_SCENARIOS.filter((scenario) => !scenario.suggest && scenario.id !== TENANT_AI_CONNECT)

  const switchRow = (id: string, on: boolean, missing?: string) => {
    const title = t(`items.${id}.name`)
    return (
      <div key={id} data-ai-scenario={id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3">
        <div className="min-w-0 flex-1 basis-60">
          <p className="font-semibold leading-5">{title}</p>
          <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{t(`items.${id}.desc`)}</p>
          {missing ? <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{t("moduleOff", { module: moduleName(missing) })}</p> : null}
        </div>
        <TenantSwitch checked={on} label={title} words={words} onChange={(next) => onChange(id, title, next ? "auto" : "off")} />
      </div>
    )
  }
  const missingModule = (id?: string) => id && !selection.features.includes(id) ? id : undefined

  return (
    <div data-tenant-ai>
      <div className="divide-y rounded-xl border">
        {switchRow(TENANT_AI_ASSISTANT, ai.assistant)}
        {switchRow(TENANT_AI_CONNECT, ai.modes[TENANT_AI_CONNECT] === "auto")}
      </div>

      <h3 className="mb-2 mt-7 text-base font-semibold">{t("actionsTitle")}</h3>
      <dl className="grid gap-3 sm:grid-cols-3">
        {(["off", "suggest", "auto"] as const).map((mode) => (
          <div key={mode} className="rounded-xl border px-4 py-3">
            <dt className="font-semibold">{t(`modes.${mode}`)}</dt>
            <dd className="text-sm leading-5 text-muted-foreground">{t(`modeHints.${mode}`)}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 divide-y rounded-xl border">
        {actions.map((scenario) => {
          const title = t(`items.${scenario.id}.name`)
          const missing = missingModule(scenario.module)
          return (
            <div key={scenario.id} data-ai-scenario={scenario.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3">
              <div className="min-w-0 flex-1 basis-60">
                <p className="font-semibold leading-5">{title}</p>
                <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{t(`items.${scenario.id}.desc`)}</p>
                {missing ? <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{t("moduleOff", { module: moduleName(missing) })}</p> : null}
              </div>
              <div role="radiogroup" aria-label={title} className="flex rounded-xl border bg-muted/40 p-1 max-sm:w-full">
                {(["off", "suggest", "auto"] as const).map((mode) => (
                  <label key={mode} className="cursor-pointer max-sm:flex-1">
                    <input
                      type="radio"
                      name={`ai-${scenario.id}`}
                      value={mode}
                      checked={ai.modes[scenario.id] === mode}
                      onChange={() => onChange(scenario.id, title, mode)}
                      className="peer sr-only"
                    />
                    <span className={`flex min-h-10 items-center justify-center rounded-lg px-3 text-center text-sm font-semibold leading-4 text-muted-foreground transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ring max-sm:px-1.5 ${CHOSEN[mode]}`}>
                      {t(`modes.${mode}`)}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )
        })}
      </div>

      <h3 className="mb-2 mt-7 text-base font-semibold">{t("reportsTitle")}</h3>
      <div className="divide-y rounded-xl border">
        {reports.map((scenario) => switchRow(scenario.id, ai.modes[scenario.id] === "auto", missingModule(scenario.module)))}
      </div>
    </div>
  )
}
