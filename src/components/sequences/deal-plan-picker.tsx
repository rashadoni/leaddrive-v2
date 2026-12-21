"use client"

/**
 * «Что сейчас с клиентом?» — the deal's way into a sequence (owner 2026-12-13, mockup «План касаний в сделке»,
 * «Давай»; before it: «даже сам не понял, как это работает»). The person names the situation, sees every step
 * with its day and text, and starts. Days are counted by the same rule the server plans them with.
 */
import { useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { computeNextStepAt } from "@/lib/sequences"
import { fillVars, type ComposerTouch } from "@/components/sequences/email-composer"
import { KIND_COLOR, KIND_ICON, capital, daysFromToday, kindOf, useDayWords } from "@/components/sequences/plan-look"
import type { DealPlan } from "@/lib/sequence-deal-plans"
import { Check, ChevronDown, FileText, Inbox, Undo2, UserPlus, Zap } from "lucide-react"

const PLAN_ICON = { "after-quote": FileText, "website-lead": Inbox, "cold-contact": UserPlus, "win-back": Undo2 } as const
const OWN_SHOWN = 3
export const planId = (plan: DealPlan) => plan.key ?? plan.sequenceId!

function planDays(plan: DealPlan, from: Date, timeZone: string): Date[] {
  let previous = from
  return plan.steps.map((step) => (previous = computeNextStepAt(previous, step.delayDays, { workdaysOnly: plan.workdaysOnly, timeZone })))
}

export function DealPlanPicker({ plans, timeZone, person, owner, busy, error, onStart }: {
  plans: DealPlan[]
  /** The company's zone: its weekend is skipped, as the server plans it. */
  timeZone: string
  person: { name: string; company: string | null; email: string | null }
  owner: string | null
  busy: boolean
  error: string
  onStart: (plan: DealPlan, autoStartOnQuote: boolean | undefined) => void
}) {
  const t = useTranslations("sequencesPage.personCard")
  const locale = useLocale()
  const { day } = useDayWords()
  const [now] = useState(() => new Date())
  const [chosenId, setChosenId] = useState<string | null>(null)
  const [openStep, setOpenStep] = useState<number | null>(0)
  const [allOwn, setAllOwn] = useState(false)
  const [auto, setAuto] = useState<Record<string, boolean>>({})
  const chosen = plans.find((plan) => planId(plan) === chosenId) ?? plans[0]
  if (!chosen) return null
  const ready = plans.filter((plan) => plan.key)
  const own = plans.filter((plan) => !plan.key)
  const ownShown = allOwn ? own : own.slice(0, OWN_SHOWN)
  const days = planDays(chosen, now, timeZone)
  const touch: ComposerTouch = { enrollmentId: "", entityName: person.name, entityCompany: person.company, entityEmail: person.email, stepSubject: null, stepBody: null }
  const autoOn = auto[planId(chosen)] ?? chosen.autoStartOnQuote

  const option = (plan: DealPlan) => {
    const id = planId(plan)
    const Icon = plan.key ? PLAN_ICON[plan.key] : Zap
    const on = plan === chosen
    const last = planDays(plan, now, timeZone).at(-1)!
    return (
      <button
        key={id}
        type="button"
        role="radio"
        aria-checked={on}
        data-plan={id}
        onClick={() => { setChosenId(id); setOpenStep(0) }}
        className={cn(
          "flex w-full items-center gap-3 rounded-xl border-[1.5px] px-3.5 py-3 text-left transition-colors",
          on ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-muted/50",
        )}
      >
        <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-[10px]", on ? "bg-primary text-primary-foreground" : "bg-muted text-foreground")}>
          <Icon className="h-[19px] w-[19px]" aria-hidden="true" />
        </span>
        <span className="min-w-0">
          {plan.fits && <span className="block text-xs font-bold text-primary">{t("fits")}</span>}
          <span className="block text-[15px] font-semibold leading-snug">{plan.key ? t(`situation.${plan.key}` as never) : plan.name}</span>
          <span className="block text-[13px] text-muted-foreground">{t("planSize", { steps: plan.steps.length, days: Math.max(daysFromToday(last, now), 0) })}</span>
        </span>
      </button>
    )
  }

  return (
    <div className="flex flex-col gap-5 @[760px]:grid @[760px]:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] @[760px]:grid-rows-[auto_1fr] @[760px]:items-start" data-plan-picker="">
      <div>
        <p className="mb-2.5 text-[15px] font-bold" id="deal-plan-question">{t("question")}</p>
        <div className="grid gap-2" role="radiogroup" aria-labelledby="deal-plan-question">
          {ready.map(option)}
          {own.length > 0 && <p className="mt-2 text-[13px] font-semibold text-muted-foreground">{t("ownPlans")}</p>}
          {ownShown.map(option)}
        </div>
        {own.length > OWN_SHOWN && !allOwn && (
          <Button variant="ghost" size="sm" className="mt-1" onClick={() => setAllOwn(true)}>{t("showAll", { count: own.length })}</Button>
        )}
      </div>

      <div className="rounded-xl bg-muted/50 p-4 @[760px]:col-start-2 @[760px]:row-span-2 @[760px]:row-start-1" data-plan-preview="">
        <p className="mb-2 text-[15px] font-bold">{t("willBe")}</p>
        <ol key={planId(chosen)}>
          {chosen.steps.map((step, index) => {
            const kind = kindOf(step.type)
            const Icon = KIND_ICON[kind]
            const open = openStep === index
            const body = step.body ? fillVars(step.body, touch) : ""
            return (
              <li
                key={index}
                className="relative pb-2 pl-[46px] before:absolute before:-bottom-2 before:left-4 before:top-5 before:w-0.5 before:bg-border last:before:hidden motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1"
                style={{ animationDelay: `${index * 60}ms`, animationFillMode: "both" }}
              >
                <span className={cn("absolute left-0 top-1 grid h-[34px] w-[34px] place-items-center rounded-full border-[1.5px] border-border bg-card", KIND_COLOR[kind])}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <button
                  type="button"
                  aria-expanded={open}
                  disabled={!body}
                  onClick={() => setOpenStep(open ? null : index)}
                  className="-ml-2 flex w-[calc(100%+0.5rem)] items-center gap-2.5 rounded-lg px-2 py-1.5 text-left enabled:hover:bg-muted"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] text-muted-foreground">{capital(day(days[index]), locale)} · {t(`kind.${kind}` as never)}</span>
                    <span className="block text-[15px] font-semibold leading-snug">{step.subject ? fillVars(step.subject, touch) : t(`kind.${kind}` as never)}</span>
                  </span>
                  {body && <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />}
                </button>
                {open && body && (
                  <div className="mb-1.5 mt-1 whitespace-pre-line rounded-[10px] border bg-card px-3 py-2.5 text-sm">
                    <span className="mb-0.5 block text-[13px] text-muted-foreground">{t(`textOf.${kind}` as never)}</span>
                    {body}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
        <p className="mt-1 flex gap-2 border-t pt-2.5 text-[13.5px] text-muted-foreground">
          <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <span>{t("stopsItself")}</span>
        </p>
      </div>

      <div className="space-y-4 border-t pt-4">
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
          <Button className="h-12 px-6 text-[15px] max-sm:w-full" disabled={busy} data-testid="deal-plan-start" onClick={() => onStart(chosen, autoOn === chosen.autoStartOnQuote ? undefined : autoOn)}>
            {t("startPlan")}
          </Button>
          <p className="min-w-0 flex-1 basis-[200px] text-[13.5px] text-muted-foreground">
            {t("firstStep", { day: day(days[0]), kind: t(`kind.${kindOf(chosen.steps[0].type)}` as never).toLocaleLowerCase(locale) })}
            {owner ? ` ${t("doneBy", { name: owner })}` : ""} {t("stopAnyTime")}
          </p>
        </div>
        {chosen.key === "after-quote" && (
          <label className="flex cursor-pointer items-center gap-3">
            <Switch checked={autoOn} onCheckedChange={(value) => setAuto((all) => ({ ...all, [planId(chosen)]: value }))} aria-label={t("autoOnQuote")} />
            <span className="text-sm font-medium">{t("autoOnQuote")}<span className="block text-[13px] font-normal text-muted-foreground">{t("autoOnQuoteAll")}</span></span>
          </label>
        )}
        <p className="text-[13px] text-muted-foreground">
          {t.rich("editTexts", { link: (chunks) => <Link href="/sequences" className="font-medium text-foreground underline underline-offset-2">{chunks}</Link> })}
        </p>
      </div>
    </div>
  )
}
