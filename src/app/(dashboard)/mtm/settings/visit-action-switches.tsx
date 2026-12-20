"use client"

import { Hint } from "@/components/hint"
import { useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { AlertCircle, Camera, Check, ChevronDown, Lightbulb, ListChecks, Lock, MessageCircle, Package, PenLine, Presentation, StickyNote } from "lucide-react"
import { cn } from "@/lib/utils"
import { MTM_CONTACT_CLASS_PRIORITY } from "@/lib/mtm/contact-classes"
import { explainMtmApiErrorOr, useMtmApiError } from "@/components/mtm/use-mtm-api-error"
import {
  SPECIAL_RULE_PRIORITY,
  VISIT_SWITCH_ACTION_KEYS,
  visitActionDetail,
  visitActionRefined,
  visitActionsAfterDetail,
  visitRuleActions,
  visitSwitchState,
  type VisitActionDetail,
  type VisitSwitchAction,
  type VisitSwitchActionKey,
  type VisitSwitchRule,
} from "@/lib/mtm/visit-action-switches"

const ICONS: Record<VisitSwitchActionKey, typeof Camera> = {
  PHOTO: Camera,
  PRESENTATION: Presentation,
  SIGNATURE: PenLine,
  VISIT_NOTE: StickyNote,
  STOCK_CHECK: Package,
  FEEDBACK: MessageCircle,
}

/** The kinds of institution a rule may name; the classes are those of the client card. */
const CLIENT_KINDS = ["PHARMACY", "CLINIC", "DOCTOR", "STORE", "OTHER"] as const

type Status = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "failed"; message: string }

const fieldClass = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"

type Level = "HIDDEN" | "OPTIONAL" | "REQUIRED"
const LEVELS: Level[] = ["HIDDEN", "OPTIONAL", "REQUIRED"]

/**
 * One choice of three for an action — «Yoxdur / Var / Məcburi» — in place of
 * two switches whose link a person had to work out (owner, 2026-12-20:
 * «внутри всё так же запутанно»).
 */
function LevelChoice({ level, disabled, label, words, onChoose }: {
  level: Level
  disabled: boolean
  label: string
  words: Record<Level, string>
  onChoose: (level: Level) => void
}) {
  return (
    <span role="radiogroup" aria-label={label} className="inline-flex shrink-0 gap-0.5 rounded-xl border border-border bg-card p-0.5">
      {LEVELS.map((candidate) => {
        const chosen = candidate === level
        return (
          <button
            key={candidate}
            type="button"
            role="radio"
            aria-checked={chosen}
            data-level={candidate}
            data-crm-color-role="toggle"
            disabled={disabled}
            onClick={() => { if (!chosen) onChoose(candidate) }}
            className={cn(
              "min-h-9 rounded-[10px] px-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
              chosen
                ? candidate === "REQUIRED" ? "bg-orange-600 text-white" : "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                : "text-muted-foreground hover:bg-muted",
            )}
          >
            {words[candidate]}
          </button>
        )
      })}
    </span>
  )
}

/**
 * One rule as a table: every visit action with two switches — shown to the
 * agent, required to finish the visit — and, one press away, the refinements
 * the server acts on.
 *
 * A change is a write, at once, to the rule the resolver reads. The company
 * table (`companyWide`) creates its rule on the first change; a group's rule
 * exists before its table is drawn. The row then shows what the server holds
 * after the reload, not what was pressed.
 *
 * The same table stands for the whole company and for every special rule, so
 * a person learns one thing (owner, 2026-10-08, shown the old three-card
 * editor under the new switches: «эту часть ты оставил без изменений»).
 */
export function VisitActionSwitches({
  rule,
  companyWide = false,
  readOnly,
  readOnlyNote,
  loading,
  onSaved,
  legacyPhotoRequired = false,
  title,
  scope,
  testId = "visit-action-switches",
}: {
  rule: VisitSwitchRule | null
  /** The table of the organization-wide rule: it may not exist yet and is created by the first change. */
  companyWide?: boolean
  readOnly: boolean
  /** Why nothing here can be pressed, in place of a silent grey table. */
  readOnlyNote?: string
  loading: boolean
  onSaved: () => Promise<void>
  /** The older «photo required on every visit» setting; see VisitSwitchDefaults. */
  legacyPhotoRequired?: boolean
  title: string
  scope?: string
  testId?: string
  /** Inside another card: no frame of its own. */
  embedded?: boolean
}) {
  const t = useTranslations("mtmVisitPolicies")
  const explainError = useMtmApiError()
  const [status, setStatus] = useState<Status>({ kind: "idle" })
  const [openKey, setOpenKey] = useState<VisitSwitchActionKey | null>(null)
  // The photo minimum while it is being typed, so that clearing the field to
  // type another number does not write «1» in between.
  const [minDraft, setMinDraft] = useState<string | null>(null)
  const defaults = { legacyPhotoRequired: companyWide && legacyPhotoRequired }
  const busy = loading || status.kind === "saving"
  const locked = busy || readOnly

  const write = async (actions: VisitSwitchAction[]) => {
    if (locked || (!rule?.id && !companyWide)) return
    setStatus({ kind: "saving" })
    try {
      const response = rule?.id
        ? await fetch(`/api/v1/mtm/visit-policies/${rule.id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ actions }),
          })
        : await fetch("/api/v1/mtm/visit-policies", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: t("companyRuleName"),
              teamId: null,
              visitType: "DEFAULT",
              priority: SPECIAL_RULE_PRIORITY,
              effectiveFrom: new Date().toISOString().slice(0, 10),
              effectiveTo: null,
              isActive: true,
              actions,
            }),
          })
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        setStatus({ kind: "failed", message: explainMtmApiErrorOr(explainError, body, response.status, t("simpleSaveFailed")) })
        return
      }
      await onSaved()
      setStatus({ kind: "saved" })
    } catch {
      setStatus({ kind: "failed", message: t("simpleSaveFailed") })
    }
  }
  const choose = (actionKey: VisitSwitchActionKey, level: Level) => {
    // The action takes the chosen level; nothing else in the rule moves.
    void write(visitRuleActions(rule, defaults).map((action) => action.actionKey === actionKey ? { ...action, mode: level } : action))
  }
  const levelWords: Record<Level, string> = { HIDDEN: t("levelHidden"), OPTIONAL: t("levelShown"), REQUIRED: t("levelRequired") }
  const refine = (actionKey: VisitSwitchActionKey, change: Partial<VisitActionDetail>) => {
    void write(visitActionsAfterDetail(rule, actionKey, change, defaults))
  }
  const commitMinimum = (current: number) => {
    const typed = minDraft === null ? Number.NaN : Number(minDraft.trim())
    setMinDraft(null)
    if (Number.isInteger(typed) && typed >= 1 && typed !== current) refine("PHOTO", { minCount: typed })
  }

  // What a refinement narrows the action to, in words, under its name.
  const refinedText = (actionKey: VisitSwitchActionKey, detail: VisitActionDetail, required: boolean) => [
    detail.customerClass ? t("refinedClass", { value: detail.customerClass }) : null,
    detail.clientKind ? t("refinedKind", { value: t(`objectTypes.${detail.clientKind}`) }) : null,
    actionKey === "PHOTO" && required && detail.minCount > 1 ? t("refinedMinimum", { count: detail.minCount }) : null,
  ].filter(Boolean).join(" · ")

  const states = VISIT_SWITCH_ACTION_KEYS.map((actionKey) => ({ actionKey, ...visitSwitchState(rule, actionKey, defaults) }))
  const shownNames = states.filter((state) => state.shown).map((state) => t(`actions.${state.actionKey}`))
  const requiredNames = states.filter((state) => state.required).map((state) => t(`actions.${state.actionKey}`))
  const bold = { b: (chunks: ReactNode) => <b className="font-semibold text-foreground">{chunks}</b> }

  const rows = (
    <div className="grid gap-2">
      {VISIT_SWITCH_ACTION_KEYS.map((actionKey) => {
        const state = visitSwitchState(rule, actionKey, defaults)
        const detail = visitActionDetail(rule, actionKey)
        const refined = visitActionRefined(rule, actionKey)
        const open = openKey === actionKey
        const Icon = ICONS[actionKey]
        const name = t(`actions.${actionKey}`)
        const narrowed = refinedText(actionKey, detail, state.required)
        const level: Level = state.required ? "REQUIRED" : state.shown ? "OPTIONAL" : "HIDDEN"
        return (
          <div key={actionKey} className="rounded-2xl bg-muted/50" data-testid={`${testId}-row-${actionKey}`}>
            <div className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-card shadow-sm", !state.shown && "opacity-50")}>
                <Icon className="h-5 w-5 text-foreground" aria-hidden="true" />
              </span>
              <div className={cn("min-w-0 flex-1", !state.shown && "opacity-60")}>
                <p className="text-sm font-semibold">{name}</p>
                <p className="text-xs text-muted-foreground">
                  {narrowed
                    ? <span className="font-medium text-foreground" data-testid={`${testId}-refined-${actionKey}`}>{narrowed}</span>
                    : t(`actionHints.${actionKey}`)}
                </p>
              </div>
              <LevelChoice level={level} disabled={locked} label={name} words={levelWords} onChoose={(chosen) => choose(actionKey, chosen)} />
              <Hint text={t("hint.refine")}>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-label={t("refineToggle", { action: name })}
                  onClick={() => { setMinDraft(null); setOpenKey(open ? null : actionKey) }}
                  className="relative inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
                >
                  <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden="true" />
                  {refined && !open ? <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" /> : null}
                </button>
              </Hint>
            </div>

            {open ? (
              <div className="mx-3 mb-3 rounded-xl bg-card p-3" data-testid={`${testId}-refine-${actionKey}`}>
                <div className={cn("grid gap-3", actionKey === "PHOTO" ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
                  {actionKey === "PHOTO" ? (
                    <label className="space-y-1 text-xs">
                      <span className="text-muted-foreground">{t("refineMinimum")}</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={100}
                        step={1}
                        value={minDraft ?? String(detail.minCount)}
                        disabled={locked || !state.required}
                        onChange={(event) => setMinDraft(event.target.value)}
                        onBlur={() => commitMinimum(detail.minCount)}
                        onKeyDown={(event) => { if (event.key === "Enter") (event.target as HTMLInputElement).blur() }}
                        className={fieldClass}
                      />
                    </label>
                  ) : null}
                  <label className="space-y-1 text-xs">
                    <span className="text-muted-foreground">{t("refineClass")}</span>
                    <select
                      value={detail.customerClass ?? ""}
                      disabled={locked || !state.shown}
                      onChange={(event) => refine(actionKey, { customerClass: event.target.value || null })}
                      className={fieldClass}
                    >
                      <option value="">{t("refineAny")}</option>
                      {MTM_CONTACT_CLASS_PRIORITY.map((value) => <option key={value} value={value}>{value}</option>)}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="text-muted-foreground">{t("refineKind")}</span>
                    <select
                      value={detail.clientKind ?? ""}
                      disabled={locked || !state.shown}
                      onChange={(event) => refine(actionKey, { clientKind: event.target.value || null })}
                      className={fieldClass}
                    >
                      <option value="">{t("refineAny")}</option>
                      {CLIENT_KINDS.map((value) => <option key={value} value={value}>{t(`objectTypes.${value}`)}</option>)}
                    </select>
                  </label>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {actionKey === "PHOTO" && !state.required ? `${t("refineMinimumNeedsRequired")} ` : ""}{t("refineHint")}
                </p>
              </div>
            ) : null}
          </div>
        )
      })}

      {companyWide ? (
        <div className="flex items-center gap-3 rounded-2xl bg-muted/50 px-3 py-2.5">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-card shadow-sm"><ListChecks className="h-5 w-5" aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{t("simpleTasks")}</p>
            <p className="text-xs text-muted-foreground">{t("simpleTasksHint")}</p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-card px-2.5 py-1 text-xs text-muted-foreground">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />{t("simpleAlways")}
          </span>
        </div>
      ) : null}
    </div>
  )

  return (
    <div className="h-full" data-testid={testId}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        {/* The panel around the company table already carries this title. */}
        <h2 className={companyWide ? "sr-only" : "text-sm font-semibold"}>{title}</h2>
        <p className="min-h-5 text-sm" role="status" data-testid={`${testId}-status`}>
          {status.kind === "saving" ? <span className="text-muted-foreground">{t("simpleSaving")}</span> : null}
          {status.kind === "saved" ? (
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
              <Check className="h-4 w-4" aria-hidden="true" />{t("simpleSaved")}
            </span>
          ) : null}
        </p>
      </div>
      {scope && !companyWide ? <p className="mt-0.5 text-sm text-muted-foreground">{scope}</p> : null}

      {/* «İndi: …» — what the table makes happen, in one sentence. */}
      {companyWide ? (
        <div data-testid={`${testId}-now`} className="mb-4 flex items-start gap-3 rounded-2xl border border-l-4 border-border border-l-orange-500 bg-card p-3 text-sm leading-relaxed">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-muted"><Lightbulb className="h-4 w-4 text-orange-500" aria-hidden="true" /></span>
          <span>
            <b className="font-semibold">{t("nowLabel")}:</b>{" "}
            {t.rich("nowButtons", { ...bold, count: shownNames.length + 1 })}{" "}
            {requiredNames.length ? t.rich("nowRequired", { ...bold, list: requiredNames.join(", ") }) : t("nowNoneRequired")}
          </span>
        </div>
      ) : null}

      {status.kind === "failed" ? (
        <p role="alert" className="mb-2 flex items-start gap-2 rounded-md border border-l-4 border-border border-l-amber-500 bg-card text-foreground dark:border-l-amber-500 px-3 py-2 text-sm">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{status.message}</span>
        </p>
      ) : null}
      {readOnly ? (
        <p className="mb-2 flex items-center gap-2 text-sm text-muted-foreground" data-testid={`${testId}-read-only`}>
          <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />{readOnlyNote ?? t("simpleReadOnly")}
        </p>
      ) : null}

      {companyWide ? (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          {rows}
          {/* What an agent sees, drawn from the table itself. */}
          <div className="rounded-[26px] bg-zinc-900 p-3 shadow-sm" data-testid={`${testId}-phone`}>
            <p className="mb-2 text-center text-xs text-zinc-300">{t("phoneTitle")}</p>
            <ul className="space-y-1.5 rounded-[18px] bg-zinc-50 p-3 dark:bg-zinc-800">
              {states.filter((state) => state.shown).map((state) => {
                const Icon = ICONS[state.actionKey as VisitSwitchActionKey]
                return (
                  <li key={state.actionKey} className="flex items-center justify-between gap-2 rounded-xl bg-card px-3 py-2.5 text-sm font-semibold">
                    <span className="flex items-center gap-2"><Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />{t(`actions.${state.actionKey}`)}</span>
                    {state.required ? <span className="rounded-md bg-orange-600 px-1.5 py-0.5 text-[11px] font-semibold text-white">{t("phoneRequired")}</span> : null}
                  </li>
                )
              })}
              <li className="flex items-center gap-2 rounded-xl bg-card px-3 py-2.5 text-sm font-semibold"><ListChecks className="h-4 w-4 text-muted-foreground" aria-hidden="true" />{t("simpleTasks")}</li>
            </ul>
          </div>
        </div>
      ) : rows}
    </div>
  )
}
