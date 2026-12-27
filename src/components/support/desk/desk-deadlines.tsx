"use client"

/**
 * How soon the customer is answered: one tile per priority, «−» and «+», and an example that moves with them. Nothing is
 * promised to a customer until «Yadda saxla» — a deadline is the company's word. Below: what happens when it is late.
 */
import { useCallback, useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Minus, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { DESK_BUTTON, PANEL, Picture, useStretch } from "@/components/support/desk/parts"
import { minutesToOffset, type EscalationActionType, type EscalationOffsetUnit, type EscalationRule, type EscalationTarget, type EscalationTriggerType } from "@/lib/escalation-rules/presentation"
import { exampleClock, stepHours } from "@/lib/ticketing/desk"
import { SLA_POLICY_PRIORITIES, type SlaPolicyPriority } from "@/lib/ticketing/sla-policy"
import { cn } from "@/lib/utils"

export interface DeadlinePolicy { id: string; priority: SlaPolicyPriority; firstResponseHours: number; resolutionHours: number; businessHoursOnly: boolean; isActive: boolean; businessCalendar?: unknown }

const PICTURE: Record<SlaPolicyPriority, string> = { critical: "documents/reprimand", high: "documents/deadline", medium: "modules/omni", low: "documents/waiting" }
/** Where a priority nobody has promised anything for starts from. */
const START: Record<SlaPolicyPriority, { first: number; solve: number }> = { critical: { first: 1, solve: 4 }, high: { first: 4, solve: 24 }, medium: { first: 8, solve: 48 }, low: { first: 24, solve: 72 } }
const HOUR = 3_600_000

function Stepper({ label, hours, onStep, disabled, testId }: { label: string; hours: number; onStep: (direction: 1 | -1) => void; disabled: boolean; testId: string }) {
  const t = useTranslations("serviceDesk.deadlines")
  const say = useStretch()
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
      <span className="font-semibold">{label}</span>
      <span className="flex items-center gap-2">
        {!disabled && <button type="button" data-testid={`${testId}-less`} aria-label={t("less", { what: label })} onClick={() => onStep(-1)} className="grid h-11 w-11 min-h-11 place-items-center rounded-xl border bg-card transition-colors motion-reduce:transition-none hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"><Minus aria-hidden className="h-[18px] w-[18px]" /></button>}
        <b className="min-w-[96px] text-center text-lg tabular-nums" aria-live="polite" data-testid={testId}>{say(hours * HOUR)}</b>
        {!disabled && <button type="button" data-testid={`${testId}-more`} aria-label={t("more", { what: label })} onClick={() => onStep(1)} className="grid h-11 w-11 min-h-11 place-items-center rounded-xl border bg-card transition-colors motion-reduce:transition-none hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"><Plus aria-hidden className="h-[18px] w-[18px]" /></button>}
      </span>
    </div>
  )
}

function DeadlineTile({ priority, label, policy, mayWrite, onSave }: { priority: SlaPolicyPriority; label: string; policy?: DeadlinePolicy; mayWrite: boolean; onSave: (priority: SlaPolicyPriority, policy: DeadlinePolicy | undefined, hours: { first: number; solve: number }) => Promise<boolean> }) {
  const t = useTranslations("serviceDesk.deadlines")
  const say = useStretch()
  const kept = policy ? { first: policy.firstResponseHours, solve: policy.resolutionHours } : null
  const [draft, setDraft] = useState<{ first: number; solve: number } | null>(null)
  const [saving, setSaving] = useState(false)
  const [warned, setWarned] = useState(false)
  const shown = draft ?? kept
  const step = (what: "first" | "solve") => (direction: 1 | -1) => {
    if (!shown) return
    const next = { ...shown, [what]: stepHours(shown[what], direction) }
    // A solution before the first answer is not a promise anybody can keep.
    if (next.solve < next.first) { setWarned(true); return }
    setWarned(false)
    setDraft(kept && next.first === kept.first && next.solve === kept.solve ? null : next)
  }
  const save = async () => {
    if (!draft) return
    setSaving(true)
    if (await onSave(priority, policy, draft)) setDraft(null)
    setSaving(false)
  }
  const onlyWork = Boolean(policy?.businessHoursOnly && policy.businessCalendar)
  const at = (hours: number) => { const { days, clock } = exampleClock(hours); return onlyWork ? `+${say(hours * HOUR)}` : days ? t("nextDay", { days, clock }) : clock }
  const middle = shown ? Math.max(28, Math.min(66, (shown.first / shown.solve) * 100)) : 0
  return (
    <section className={cn(PANEL, "grid content-start gap-4")} data-testid={`deadline-${priority}`}>
      <div className="flex items-center gap-3"><Picture name={PICTURE[priority]} /><div><h2 className="text-lg font-bold leading-tight">{label}</h2><p className="text-sm text-muted-foreground">{t(`when.${priority}`)}</p></div></div>
      {!shown ? (
        <div className="grid justify-items-start gap-3"><p className="text-[15px] text-muted-foreground">{t("none")}</p>{mayWrite && <Button type="button" variant="outline" className={DESK_BUTTON} data-testid={`deadline-${priority}-start`} onClick={() => setDraft(START[priority])}><Plus aria-hidden />{t("start")}</Button>}</div>
      ) : (
        <>
          <Stepper label={t("first")} hours={shown.first} onStep={step("first")} disabled={!mayWrite || saving} testId={`deadline-${priority}-first`} />
          <Stepper label={t("solve")} hours={shown.solve} onStep={step("solve")} disabled={!mayWrite || saving} testId={`deadline-${priority}-solve`} />
          {warned && <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">{t("order")}</p>}
          <div aria-label={t("example")} role="img" className="relative mx-9 mb-1 mt-1 h-[58px]">
            <span className="absolute inset-x-0 top-[5px] h-2 rounded-full bg-emerald-600/80" />
            <span className="absolute left-0 top-[5px] h-2 rounded-l-full bg-orange-600" style={{ width: `${middle}%` }} />
            {([[0, onlyWork ? "0" : "10:00", t("wrote")], [middle, at(shown.first), t("answered")], [100, at(shown.solve), t("solved")]] as const).map(([left, clock, word]) => (
              <span key={word} className="absolute top-0 grid -translate-x-1/2 justify-items-center text-center text-[13px] leading-tight text-muted-foreground" style={{ left: `${left}%` }}><i aria-hidden className="mb-1 block h-[18px] w-[18px] rounded-full border-[5px] border-foreground bg-card" /><b className="whitespace-nowrap tabular-nums text-foreground">{clock}</b>{word}</span>
            ))}
          </div>
          {onlyWork && <p className="text-sm text-muted-foreground">{t("workHours")}</p>}
          {draft && <div className="flex flex-wrap gap-2"><Button type="button" data-testid={`deadline-${priority}-save`} disabled={saving} onClick={() => void save()} className={DESK_BUTTON}>{saving && <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />}{t("save")}</Button><Button type="button" variant="ghost" disabled={saving} onClick={() => { setDraft(null); setWarned(false) }} className={DESK_BUTTON}>{t("undo")}</Button></div>}
        </>
      )}
    </section>
  )
}

export function DeadlineTiles({ policies, mayWrite, priorityLabel, onSave }: { policies: DeadlinePolicy[]; mayWrite: boolean; priorityLabel: (priority: SlaPolicyPriority) => string; onSave: Parameters<typeof DeadlineTile>[0]["onSave"] }) {
  return (
    <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,400px),1fr))]" data-testid="deadline-tiles">
      {SLA_POLICY_PRIORITIES.map((priority) => <DeadlineTile key={priority} priority={priority} label={priorityLabel(priority)} policy={policies.find((policy) => policy.isActive && policy.priority === priority)} mayWrite={mayWrite} onSave={onSave} />)}
    </div>
  )
}

/** A rule as one sentence: when, and what happens. */
export function RuleSentence({ draft }: { draft: { triggerType: EscalationTriggerType; offsetValue: number; offsetUnit: EscalationOffsetUnit; level: number; actionType: EscalationActionType; actionTarget: EscalationTarget } }) {
  const t = useTranslations("escalationRules")
  const duration = t(`duration.${draft.offsetUnit}`, { count: draft.offsetValue })
  const trigger = draft.triggerType === "resolution_warning"
    ? t("sentenceBefore", { duration })
    : draft.triggerType === "first_response_breach"
      ? t("sentenceAfterFirstResponse", { duration })
      : t("sentenceAfterResolution", { duration })
  const action = draft.actionType === "notify"
    ? t("sentenceNotify", { target: t(`targets.${draft.actionTarget}`) })
    : t(`sentenceActions.${draft.actionType}`)
  return <span>{t("sentence", { trigger, action, level: draft.level })}</span>
}

export const RULE_PICTURE: Record<EscalationTriggerType, string> = { resolution_warning: "documents/waiting", first_response_breach: "modules/omni", resolution_breach: "documents/deadline" }

/** The same rules as on their own page, with only the switch: writing them is done there. */
export function LateRules() {
  const t = useTranslations("serviceDesk.deadlines")
  const tr = useTranslations("escalationRules")
  const [rules, setRules] = useState<EscalationRule[] | null>(null)
  const [mayWrite, setMayWrite] = useState(false)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [failed, setFailed] = useState("")
  const load = useCallback(async () => {
    const response = await fetch("/api/v1/escalation-rules").catch(() => null)
    const body = await response?.json().catch(() => null)
    if (response?.ok && Array.isArray(body?.data)) { setRules(body.data); setMayWrite(Boolean(body.permissions?.canWrite)) }
  }, [])
  useEffect(() => { void load() }, [load])
  if (!rules) return null
  const turn = async (rule: EscalationRule) => {
    setSavingId(rule.id)
    setFailed("")
    const response = await fetch(`/api/v1/escalation-rules/${rule.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ isActive: !rule.isActive }) }).catch(() => null)
    if (response?.ok) setRules((held) => held?.map((item) => (item.id === rule.id ? { ...item, isActive: !rule.isActive } : item)) ?? null)
    else setFailed(tr("saveFailed"))
    setSavingId(null)
  }
  return (
    <section className="grid gap-3" data-testid="late-rules">
      <h2 className="text-lg font-bold">{t("late")}</h2>
      {rules.length === 0 && <p className="text-[15px] text-muted-foreground">{t("lateNone")}</p>}
      {failed && <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">{failed}</p>}
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr))]">
        {rules.map((rule) => {
          const offset = minutesToOffset(rule.triggerMinutes)
          return (
            <div key={rule.id} className={cn(PANEL, "flex items-center gap-3")}>
              <Picture name={RULE_PICTURE[rule.triggerType]} />
              <div className="min-w-0 flex-1"><p className="font-bold leading-tight">{rule.name}</p><p className="mt-0.5 text-sm text-muted-foreground"><RuleSentence draft={{ triggerType: rule.triggerType, offsetValue: offset.value, offsetUnit: offset.unit, level: rule.level, actionType: rule.actions[0]?.type ?? "notify", actionTarget: rule.actions[0]?.target ?? "manager" }} /></p></div>
              <Switch checked={rule.isActive} disabled={!mayWrite || savingId !== null} onCheckedChange={() => void turn(rule)} aria-label={rule.name} data-testid={`late-rule-${rule.id}`} />
            </div>
          )
        })}
      </div>
      <a href="/settings/escalation" className="inline-flex min-h-11 w-fit items-center font-semibold text-orange-800 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300">{t("lateMore")}</a>
    </section>
  )
}
