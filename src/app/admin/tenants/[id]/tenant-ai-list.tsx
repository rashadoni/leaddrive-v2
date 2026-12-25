"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { ChevronRight, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { TenantModuleSelection } from "@/lib/admin-sidebar-catalog"
import { foldWallText } from "@/lib/module-wall"
import {
  TENANT_AI_ASSISTANT,
  TENANT_AI_CONNECT,
  TENANT_AI_GROUPS,
  type TenantAiChange,
  type TenantAiGroup,
  type TenantAiMode,
  type TenantAiScenario,
  type TenantAiState,
} from "@/lib/tenant-ai-access"
import { TenantSwitch } from "./tenant-switch"

const MODES = ["off", "suggest", "auto"] as const

const CHOSEN: Record<TenantAiMode, string> = {
  off: "peer-checked:bg-foreground peer-checked:text-background",
  suggest: "peer-checked:bg-amber-700 peer-checked:text-white",
  auto: "peer-checked:bg-green-700 peer-checked:text-white",
}

const ALL_SCENARIOS = TENANT_AI_GROUPS.flatMap((group) => group.scenarios)

type Filter = "all" | "on" | "off"

function ModeChoice({ name, label, value, labels, onChoose }: {
  name: string
  label: string
  /** Null: the rows of a section differ. */
  value: TenantAiMode | null
  labels: Record<TenantAiMode, string>
  onChoose: (mode: TenantAiMode) => void
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-xl border bg-muted/40 p-1 max-sm:w-full">
      {MODES.map((mode) => (
        <label key={mode} className="cursor-pointer max-sm:flex-1">
          <input type="radio" name={name} value={mode} checked={value === mode} onChange={() => onChoose(mode)} className="peer sr-only" />
          <span className={`flex min-h-10 items-center justify-center rounded-lg px-3 text-center text-sm font-semibold leading-4 text-muted-foreground transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ring max-sm:px-1.5 ${CHOSEN[mode]}`}>
            {labels[mode]}
          </span>
        </label>
      ))}
    </div>
  )
}

/**
 * «Что ИИ делает сам», by the CRM's own sections. Owner, 2026-12-25: «как то надо сгруппировать… если так
 * по списку пойдет то он будет длинный»; the clickable mock-up — «перенеси». A new scenario lands in its
 * module's section by itself (`TENANT_AI_GROUPS`).
 */
export function TenantAiList({ ai, selection, moduleName, words, onChange, onModule }: {
  ai: TenantAiState
  selection: TenantModuleSelection
  moduleName: (id: string) => string
  words: { on: string; off: string }
  onChange: (changes: TenantAiChange[], title: string) => void
  onModule: (id: string) => void
}) {
  const t = useTranslations("admin.aiCard")
  const modeOf = (id: string): TenantAiMode => ai.modes[id] ?? "off"
  const isOn = (scenario: TenantAiScenario) => modeOf(scenario.id) !== "off"
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  // At first only what works for this client is open.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(TENANT_AI_GROUPS.filter((group) => group.scenarios.some(isOn)).map((group) => group.id)))
  const [asking, setAsking] = useState<string | null>(null)

  const labels = { off: t("modes.off"), suggest: t("modes.suggest"), auto: t("modes.auto") }
  const nameOf = (group: TenantAiGroup) => group.named ? t(`groups.${group.id}`) : moduleName(group.id)
  const missing = (id?: string) => id && !selection.features.includes(id) ? id : undefined
  /** The module a whole section waits for: nothing in it can work. */
  const groupMissing = (group: TenantAiGroup) => group.scenarios.every((scenario) => missing(scenario.module)) ? group.scenarios[0].module : undefined

  const needle = foldWallText(query.trim())
  const narrowed = needle !== "" || filter !== "all"
  const found = (group: TenantAiGroup) => group.scenarios.filter((scenario) =>
    (filter === "all" || (filter === "on") === isOn(scenario))
    && (!needle || [nameOf(group), t(`items.${scenario.id}.name`), t(`items.${scenario.id}.desc`)].some((text) => foldWallText(text).includes(needle))))
  const onCount = ALL_SCENARIOS.filter(isOn).length

  const switchRow = (id: string, on: boolean, note?: string) => {
    const title = t(`items.${id}.name`)
    return (
      <div key={id} data-ai-scenario={id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3">
        <div className="min-w-0 flex-1 basis-60">
          <p className="font-semibold leading-5">{title}</p>
          <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{t(`items.${id}.desc`)}</p>
          {note ? <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{note}</p> : null}
        </div>
        <TenantSwitch checked={on} label={title} words={words} onChange={(next) => onChange([{ id, mode: next ? "auto" : "off" }], title)} />
      </div>
    )
  }

  const scenarioRow = (scenario: TenantAiScenario, waiting: boolean) => {
    const own = waiting ? undefined : missing(scenario.module)
    const note = own ? t("moduleOff", { module: moduleName(own) }) : undefined
    if (!scenario.suggest) return switchRow(scenario.id, isOn(scenario), note)
    const title = t(`items.${scenario.id}.name`)
    const mode = modeOf(scenario.id)
    return (
      <div key={scenario.id} data-ai-scenario={scenario.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3">
        <div className="min-w-0 flex-1 basis-60">
          <p className="font-semibold leading-5">{title}</p>
          <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{t(`items.${scenario.id}.desc`)}</p>
          {note ? <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{note}</p> : null}
          {mode === "off" ? null : (
            <p data-ai-effect="" className={`mt-0.5 text-sm font-medium leading-5 ${mode === "suggest" ? "text-amber-800 dark:text-amber-300" : "text-green-800 dark:text-green-300"}`}>
              {t(mode === "suggest" ? "effects.suggest" : scenario.reachesCustomer ? "effects.customer" : "effects.auto")}
            </p>
          )}
        </div>
        <ModeChoice name={`ai-${scenario.id}`} label={title} value={mode} labels={labels} onChoose={(next) => onChange([{ id: scenario.id, mode: next }], title)} />
      </div>
    )
  }

  const chooseAll = (group: TenantAiGroup, mode: TenantAiMode) => {
    setAsking(null)
    setOpen((current) => new Set(current).add(group.id))
    const changes = group.scenarios.filter((scenario) => scenario.suggest && modeOf(scenario.id) !== mode).map((scenario) => ({ id: scenario.id, mode }))
    if (changes.length > 0) onChange(changes, t("wholeGroup", { group: nameOf(group) }))
  }

  const section = (group: TenantAiGroup) => {
    const rows = found(group)
    if (rows.length === 0) return null
    const name = nameOf(group)
    const waiting = groupMissing(group)
    const actions = group.scenarios.filter((scenario) => scenario.suggest)
    const toCustomer = actions.filter((scenario) => scenario.reachesCustomer && modeOf(scenario.id) !== "auto")
    const same = actions.length > 0 && actions.every((scenario) => modeOf(scenario.id) === modeOf(actions[0].id)) ? modeOf(actions[0].id) : null
    const expanded = narrowed || open.has(group.id)
    return (
      <section key={group.id} data-ai-group={group.id} aria-label={name} className="mt-3 rounded-xl border">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-2">
          <button
            type="button"
            aria-expanded={expanded}
            disabled={narrowed}
            onClick={() => setOpen((current) => {
              const next = new Set(current)
              if (!next.delete(group.id)) next.add(group.id)
              return next
            })}
            className="flex min-h-12 min-w-0 flex-1 basis-60 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronRight className={`h-5 w-5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${expanded ? "rotate-90" : ""}`} aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-base font-semibold leading-5">{name}</span>
              <span className="mt-0.5 block text-sm leading-5 text-muted-foreground">{t("onOf", { on: group.scenarios.filter(isOn).length, all: group.scenarios.length })}</span>
            </span>
          </button>
          {waiting ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={() => onModule(waiting)}>{t("enableModule")}</Button>
          ) : actions.length > 1 ? (
            <ModeChoice
              name={`ai-group-${group.id}`}
              label={t("wholeGroup", { group: name })}
              value={same}
              labels={labels}
              onChoose={(mode) => mode === "auto" && toCustomer.length > 0 ? setAsking(group.id) : chooseAll(group, mode)}
            />
          ) : null}
        </div>
        {asking === group.id && toCustomer.length > 0 ? (
          <div role="alert" data-ai-ask="" className={`flex flex-wrap items-center gap-3 border-t bg-amber-100 px-4 py-3 text-amber-950 dark:bg-amber-950 dark:text-amber-50 ${expanded ? "" : "rounded-b-xl"}`}>
            <p className="min-w-0 flex-1 basis-60 text-sm leading-5">
              {t("ask", { items: toCustomer.map((scenario) => `«${t(`items.${scenario.id}.name`)}»`).join(", ") })}
            </p>
            <div className="flex gap-2">
              <Button type="button" className="min-h-11" onClick={() => chooseAll(group, "auto")}>{t("askYes")}</Button>
              <Button type="button" variant="outline" className="min-h-11 text-foreground" onClick={() => setAsking(null)}>{t("askNo")}</Button>
            </div>
          </div>
        ) : null}
        <div hidden={!expanded} className="divide-y border-t">{rows.map((scenario) => scenarioRow(scenario, Boolean(waiting)))}</div>
      </section>
    )
  }

  const working = TENANT_AI_GROUPS.filter((group) => !groupMissing(group)).map(section).filter(Boolean)
  const waitingGroups = TENANT_AI_GROUPS.filter((group) => groupMissing(group)).map(section).filter(Boolean)

  return (
    <div data-tenant-ai>
      <div className="divide-y rounded-xl border">
        {switchRow(TENANT_AI_ASSISTANT, ai.assistant)}
        {switchRow(TENANT_AI_CONNECT, modeOf(TENANT_AI_CONNECT) === "auto")}
      </div>

      <h3 className="mt-7 text-base font-semibold">{t("actionsTitle")}</h3>
      <p className="mb-3 mt-1 text-sm leading-5 text-muted-foreground">
        {(["suggest", "auto"] as const).map((mode) => <span key={mode} className="mr-3 inline-block"><b className="text-foreground">{labels[mode]}</b>: {t(`modeHints.${mode}`)}</span>)}
      </p>
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-1 basis-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("search")} aria-label={t("search")} className="h-11 pl-9" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {([["all", ALL_SCENARIOS.length], ["on", onCount], ["off", ALL_SCENARIOS.length - onCount]] as const).map(([id, count]) => (
            <button
              key={id}
              type="button"
              data-crm-filter=""
              data-ai-filter={id}
              data-state={filter === id ? "active" : "inactive"}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className="min-h-11 rounded-lg px-3.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t(`filters.${id}`, { count })}
            </button>
          ))}
        </div>
      </div>

      {working}
      {waitingGroups.length > 0 ? (
        <>
          <h3 className="mt-7 text-base font-semibold">{t("waitingTitle")}</h3>
          <p className="mt-1 text-sm leading-5 text-muted-foreground">{t("waitingHint")}</p>
          {waitingGroups}
        </>
      ) : null}
      {working.length + waitingGroups.length === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
          {needle ? t("nothing", { query: query.trim() }) : t(filter === "on" ? "allOff" : "allOn")}
        </p>
      ) : null}
    </div>
  )
}
