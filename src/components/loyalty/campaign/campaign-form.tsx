"use client"

/**
 * A receipt campaign, made and changed in five steps: name and days, products, prizes, stores, a last look — and beside
 * each step what comes out of it. A draft is saved or started from the last step; once the campaign has started, a change
 * of the rules is a proposal a second person approves, and the steps that need it say so.
 */
import { useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { CalendarDays, Gift, Lock, Play, RotateCcw, Rocket, Save, ShoppingBasket, Store, Zap } from "lucide-react"
import { Button } from "@/components/ui/button"
import { GuidedLayout, StepCard, StepNav, StepRail, type GuidedStep } from "@/components/loyalty/guided/guided"
import type { CampaignState } from "@/lib/loyalty/campaign/admin"
import { chanceFromPercent, percentText, type RulesProblem } from "@/lib/loyalty/campaign/rules"
import { NEW_PRODUCT, STEPS, bodyOf, daysBetween, draftOf, firstProblem, keepDraft, keptDraft, printedOf, stepOf, stepProblem, type Draft, type Problem, type StepKey } from "./campaign-draft"
import { Notice, ask, dayText } from "./campaign-parts"
import { OddsPreview, PhonePreview, PosterPreview, ReceiptPreview } from "./campaign-previews"
import { DaysStep, GoStep, PrizesStep, ProductsStep, StoresStep } from "./campaign-steps"

const LOOK = {
  days: { icon: CalendarDays, tint: "amber" },
  products: { icon: ShoppingBasket, tint: "green" },
  prizes: { icon: Gift, tint: "orange" },
  stores: { icon: Store, tint: "teal" },
  go: { icon: Rocket, tint: "brand" },
} as const

export function CampaignForm({ state, onSaved }: { state: CampaignState | null; onSaved: (id: string, start: "started" | "saved" | "proposed" | { failed: string }) => void }) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  const g = useTranslations("slice2.loyaltyCampaigns.guide")
  const locale = useLocale()
  const started = state !== null && state.status !== "draft"
  const readOnly = state !== null && (!state.mayManage || state.status === "finished")
  const steps: readonly StepKey[] = started ? STEPS.filter((step) => step !== "go") : STEPS
  const [draft, setDraft] = useState<Draft>(() => draftOf(state))
  const [step, setStep] = useState<StepKey>(state?.status === "draft" ? "go" : "days")
  const [touched, setTouched] = useState(false)
  /** The steps the person tried to go on from: only these are said to be wrong. */
  const [tried, setTried] = useState<ReadonlySet<StepKey>>(new Set())
  const [problem, setProblem] = useState<Problem | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [restored, setRestored] = useState(false)
  const top = useRef<HTMLFormElement>(null)

  // The campaign is asked for every 20 s: what was typed is not replaced by it.
  useEffect(() => {
    if (state && !touched) setDraft(draftOf(state))
  }, [state, touched])
  // A new campaign left half-made in this tab is still there when the person comes back.
  useEffect(() => {
    if (state) return
    const kept = keptDraft()
    if (!kept) return
    setDraft(kept)
    setTouched(true)
    setRestored(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the new form opens
  }, [])
  useEffect(() => {
    if (!state && touched) keepDraft(draft)
  }, [state, touched, draft])
  useEffect(() => {
    if (!touched) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [touched])

  function change(part: Partial<Draft>) {
    setDraft((now) => ({ ...now, ...part }))
    setTouched(true)
    setProblem(null)
    setNote(null)
  }

  function open(next: StepKey) {
    setStep(next)
    setProblem(null)
    // The new step starts at its top, wherever the button that opened it was.
    requestAnimationFrame(() => top.current?.scrollIntoView?.({ behavior: "smooth", block: "start" }))
  }

  // The place that stopped the way on is brought to the eye, with the cursor in it.
  useEffect(() => {
    if (!problem) return
    const spot = top.current?.querySelector<HTMLElement>("[data-problem], [role=alert]")
    spot?.scrollIntoView?.({ behavior: "smooth", block: "center" })
    spot?.querySelector<HTMLElement>("input")?.focus({ preventScroll: true })
  }, [problem])

  const stop = (found: Problem) => {
    const where = stepOf(found)
    setStep(where)
    setTried((now) => new Set(now).add(where))
    setProblem({ ...found })
  }

  function goOn() {
    const found = stepProblem(step, draft)
    if (found) return stop(found)
    open(steps[steps.indexOf(step) + 1])
  }

  async function save(start: boolean) {
    if (busy) return
    const found = firstProblem(draft)
    if (found) return stop(found)
    setBusy(true)
    setNote(null)
    // A draft nobody has touched is started as it is saved.
    const saved = state && !touched ? ({ ok: true, data: { id: state.id, proposed: false } } as const) : await ask<{ id: string; proposed: boolean }>(state ? `/${encodeURIComponent(state.id)}` : "", bodyOf(draft), state ? "PUT" : "POST")
    const answer = !saved.ok && state && saved.code === "NOTHING_CHANGED" && start ? ({ ok: true, data: { id: state.id, proposed: false } } as const) : saved
    if (!answer.ok) {
      setBusy(false)
      if (answer.code === "RULES") return stop({ what: answer.body.problem as RulesProblem, row: answer.body.row as number | undefined })
      return setNote({ ok: false, text: answer.code === "BELOW_WON" ? t("errors.BELOW_WON", { prize: String(answer.body.prize ?? "") }) : t.has(`errors.${answer.code}`) ? t(`errors.${answer.code}`) : t("errors.FAILED") })
    }
    const { id, proposed } = answer.data
    const go = start ? await ask(`/${encodeURIComponent(id)}/action`, { action: "start" }) : null
    setBusy(false)
    setTouched(false)
    setRestored(false)
    if (!state) keepDraft(null)
    if (!go && state) setNote({ ok: true, text: proposed ? t("form.proposed") : t("form.saved") })
    onSaved(id, go ? (go.ok ? "started" : { failed: go.code }) : proposed ? "proposed" : "saved")
  }

  function throwAway() {
    keepDraft(null)
    setDraft(draftOf(state))
    setTouched(false)
    setRestored(false)
    setTried(new Set())
    setProblem(null)
    setNote(null)
    if (!state) setStep("days")
  }

  const filled = {
    products: draft.products.filter((row) => row.name.trim()).length,
    prizes: draft.prizes.filter((row) => row.name.trim()).length,
    stores: draft.stores.filter((row) => row.name.trim()).length,
  }
  const chance = draft.prizes.reduce((sum, row) => sum + (chanceFromPercent(row.chance) ?? 0), 0)
  const value: Record<StepKey, string | null> = {
    days: daysBetween(draft.startsOn, draft.endsOn) !== null ? `${dayText(draft.startsOn).slice(0, 5)} – ${dayText(draft.endsOn)}` : null,
    products: filled.products > 0 ? g("value.products", { count: filled.products }) : null,
    prizes: filled.prizes > 0 ? g("value.prizes", { count: filled.prizes, percent: percentText(Math.min(chance, 10_000), locale) }) : null,
    stores: filled.stores > 0 ? g("value.stores", { count: filled.stores }) : g("value.oneQr"),
    go: null,
  }
  const rail: Array<GuidedStep<StepKey>> = steps.map((key) => {
    const good = stepProblem(key, draft) === null
    const all = key === "go" ? false : good
    return { key, title: g(`steps.${key}`), ...LOOK[key], value: value[key], done: all && (key !== "stores" || state !== null || steps.indexOf(step) > steps.indexOf("stores") || filled.stores > 0), wrong: tried.has(key) && !good }
  })

  const at = steps.indexOf(step)
  const next = steps[at + 1]
  const props = { draft, change, problem, state }
  const preview =
    step === "products" ? <ReceiptPreview draft={draft} canEdit={!readOnly} onAddPrinted={(text, index) => change({ products: draft.products.map((row, i) => (i === index ? { ...row, printed: [...new Set([...printedOf(row), text])], typing: "" } : row)) })} />
    : step === "prizes" ? <OddsPreview draft={draft} />
    : step === "stores" ? <PosterPreview draft={draft} qr={state?.qr ?? null} />
    : <PhonePreview draft={draft} />
  const rule = started && !readOnly && (
    <p className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100" data-testid="step-rule">
      {step === "stores" ? <Zap className="mt-1 h-4 w-4 shrink-0" aria-hidden /> : <Lock className="mt-1 h-4 w-4 shrink-0" aria-hidden />}{step === "stores" ? g("atOnce") : step === "days" ? g("secondDays") : g("second")}
    </p>
  )

  return (
    <form ref={top} onSubmit={(event) => event.preventDefault()} className="scroll-mt-4 space-y-4" data-testid="campaign-form">
      {readOnly && <Notice tone="calm">{state?.status === "finished" ? t("form.finished") : t("askManager")}</Notice>}
      {restored && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm" role="status" data-testid="campaign-restored">
          <span>{g("restored")}</span>
          <Button type="button" size="sm" variant="outline" onClick={throwAway}><RotateCcw /> {g("startOver")}</Button>
        </div>
      )}
      <StepRail steps={rail} current={step} onPick={open} label={g("railLabel")} />

      <GuidedLayout preview={preview}>
        <fieldset disabled={readOnly} className="min-w-0">
          <StepCard
            key={step}
            title={g(`${step}Title`)}
            text={g(`${step}Text`)}
            testId={`step-card-${step}`}
            footer={
              readOnly ? undefined : step === "go" ? (
                <StepNav back={() => open("stores")} backLabel={g("back")}>
                  <Button type="button" size="lg" variant="outline" className="px-6 max-sm:order-2 max-sm:w-full" aria-disabled={busy} onClick={() => void save(false)} data-testid="campaign-save"><Save /> {t("form.create")}</Button>
                  <Button type="button" size="lg" className="max-sm:order-1 max-sm:w-full" aria-disabled={busy} onClick={() => void save(true)} data-testid="campaign-start"><Play /> {t("start")}</Button>
                </StepNav>
              ) : (
                <StepNav back={at > 0 ? () => open(steps[at - 1]) : undefined} backLabel={g("back")} next={next ? goOn : undefined} nextLabel={next && g("next", { step: g(`steps.${next}`) })} nextTestId="step-next" />
              )
            }
          >
            {rule}
            {step === "days" && <DaysStep {...props} />}
            {step === "products" && <ProductsStep {...props} draft={draft.products.length ? draft : { ...draft, products: [NEW_PRODUCT] }} readOnly={readOnly} />}
            {step === "prizes" && <PrizesStep {...props} />}
            {step === "stores" && <StoresStep {...props} readOnly={readOnly} />}
            {step === "go" && (
              <>
                <GoStep draft={draft} onPick={open} />
                <p className="flex items-start gap-2.5 rounded-xl bg-muted/60 px-4 py-3 text-sm leading-6"><Lock className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />{t("sure.start")}</p>
              </>
            )}
          </StepCard>
        </fieldset>
      </GuidedLayout>

      {note && <Notice tone={note.ok ? "good" : "bad"} testId="form-note">{note.text}</Notice>}
      {started && !readOnly && touched && (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-3 pl-5 shadow-lg" data-testid="campaign-unsaved">
          <p className="min-w-0 flex-1 text-sm font-medium">{g("unsaved")}</p>
          <Button type="button" variant="outline" onClick={throwAway}>{t("form.revert")}</Button>
          <Button type="button" aria-disabled={busy} onClick={() => void save(false)} data-testid="campaign-save"><Save /> {t("form.save")}</Button>
        </div>
      )}
    </form>
  )
}
