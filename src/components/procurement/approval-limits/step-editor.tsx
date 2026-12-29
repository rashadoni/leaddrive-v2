"use client"

/** One step opened: from which sum, who decides and in what order, whom to add. Every press is seen above at once; saving is the page's. */
import { useState } from "react"
import { ArrowDown, ArrowUp, Check, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { numText } from "@/components/record-card/numbers"
import { getCurrencySymbol } from "@/lib/currency"
import { APPROVER_ROLES, type Approver } from "@/lib/procurement/approval"
import { decidersOf, endOf, keyOf, MAX_APPROVERS, sameApprover, withApprover, withBorder, withOrder, withoutStep, type BorderProblem, type LadderPerson, type LadderStep } from "@/lib/procurement/approval-ladder"
import { cn } from "@/lib/utils"
import { Faces, type LimitWords } from "./words"

const CHOICE = "border-[1.5px] bg-card text-left transition-colors hover:border-orange-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-45 aria-pressed:border-[#c8450c] aria-pressed:bg-orange-50 dark:aria-pressed:bg-orange-950/40"
const MANY = 12
/** «1 000», «1,000», «1.000» are a thousand; «1000,50» is a thousand and a half. */
export const typedSumOf = (typed: string): number => {
  const digits = typed.replace(/[^\d.,]/g, "")
  return Number(/^\d{1,3}([.,]\d{3})+$/.test(digits) ? digits.replace(/[.,]/g, "") : digits.replace(",", ".")) || 0
}

export function StepEditor({ steps, index, people, recent, currency, words, onSteps, onClose }: {
  steps: LadderStep[]; index: number; people: LadderPerson[]; recent: Array<number | null> | null; currency: string; words: LimitWords
  onSteps: (steps: LadderStep[], sum?: number) => void
  onClose: () => void
}) {
  const { t, locale } = words
  // The first step begins at nothing: its question is where it ends, which is where the second begins.
  const border = index === 0 ? 1 : index, held = steps[border]
  const [typed, setTyped] = useState<string | null>(null)
  const [wrong, setWrong] = useState<BorderProblem | null>(null)
  const [search, setSearch] = useState("")
  const step = steps[index], full = step.who.length >= MAX_APPROVERS

  const place = (sum: number) => {
    const next = withBorder(steps, border, sum)
    if (!Array.isArray(next)) { setWrong(next); return }
    setWrong(null); setTyped(null); onSteps(next, sum)
  }
  const typedSum = () => { if (typed !== null) place(typedSumOf(typed)) }
  const low = steps[border - 1]?.from ?? 0, high = held ? endOf(steps, border) : null
  const above = held && recent ? recent.filter((sum) => sum === null || sum >= held.from).length : null
  const found = people.filter((person) => person.name.toLocaleLowerCase("az").includes(search.trim().toLocaleLowerCase("az")))

  return (
    <div className="mb-4 grid grid-cols-[minmax(0,1fr)] gap-6 rounded-2xl bg-muted/60 p-4 @[560px]:p-5" data-testid={`step-editor-${index}`}>
      {held && (
        <section className="space-y-2.5">
          <h3 className="text-[17px] font-bold leading-snug"><label htmlFor="step-border">{t(index === 0 ? "edit.endsAt" : "edit.startsAt")}</label></h3>
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn("flex min-h-12 items-center gap-1.5 rounded-[13px] border-[1.5px] bg-card px-3.5 text-[19px] font-bold focus-within:ring-2 focus-within:ring-[#c8450c]", wrong && "border-red-600")}>
              <input
                id="step-border" inputMode="decimal" autoComplete="off" aria-invalid={wrong ? true : undefined} aria-describedby="step-border-says"
                className="w-[6.2rem] bg-transparent text-right tabular-nums outline-none" value={typed ?? numText(held.from, locale, 2)}
                onChange={(event) => { setTyped(event.target.value); setWrong(null) }} onBlur={typedSum} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); typedSum() } }}
              />{getCurrencySymbol(currency)}
            </span>
            {[500, 1000, 2000, 5000, 10_000, 50_000].filter((sum) => sum > low && (high === null || sum < high)).slice(0, 5).map((sum) => (
              <button key={sum} type="button" data-crm-color-role="toggle" aria-pressed={sum === held.from} onClick={() => place(sum)} className={cn(CHOICE, "min-h-[44px] rounded-[11px] px-3.5 text-[14.5px] font-semibold tabular-nums")}>{words.sum(sum)}</button>
            ))}
          </div>
          <p id="step-border-says" role="status" className={cn("text-[14.5px]", wrong ? "font-medium text-red-700 dark:text-red-300" : "text-muted-foreground")} data-testid="border-says">
            {wrong ? t(wrong.problem === "low" ? "edit.tooLow" : "edit.tooHigh", { sum: words.sum(wrong.limit) }) : above !== null ? t("edit.above", { count: above }) : ""}
          </p>
        </section>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-8 gap-y-6 @[900px]:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <section className="space-y-2.5">
          <h3 className="text-[17px] font-bold leading-snug">{t("edit.who")}</h3>
          <p className="max-w-[64ch] text-[14.5px] text-muted-foreground">{t("edit.whoHint")}</p>
          <ol className="space-y-1.5" data-testid="step-queue">
            {step.who.map((one, at) => (
              <li key={keyOf(one)} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[14px] bg-card py-2 pl-3.5 pr-2 @[480px]:flex-nowrap">
                <b aria-hidden className="w-4 shrink-0 text-[17px] text-orange-800 dark:text-orange-300">{at + 1}</b>
                <Faces one={one} people={people} small ring="ring-card" />
                <span className="min-w-[9.5rem] flex-1 @[480px]:min-w-0"><b className="block text-[14.5px] font-semibold leading-tight">{words.name(one)}</b><small className="block text-[13px] leading-snug text-muted-foreground">{words.behind(one)}</small></span>
                <span className="ml-auto flex shrink-0 gap-1">
                  {([[-1, "up", ArrowUp], [1, "down", ArrowDown]] as const).map(([by, word, Icon]) => (
                    <button key={word} type="button" disabled={by < 0 ? at === 0 : at === step.who.length - 1} aria-label={t(`edit.${word}`, { name: words.name(one) })} onClick={() => onSteps(withOrder(steps, index, at, by))} className={cn(CHOICE, "grid h-10 w-10 place-items-center rounded-[11px] border")}><Icon className="h-[18px] w-[18px]" aria-hidden /></button>
                  ))}
                  <button type="button" disabled={step.who.length < 2} aria-label={t("edit.takeOut", { name: words.name(one) })} onClick={() => onSteps(withApprover(steps, index, one))} className={cn(CHOICE, "grid h-10 w-10 place-items-center rounded-[11px] border")}><X className="h-[18px] w-[18px]" aria-hidden /></button>
                </span>
              </li>
            ))}
          </ol>
        </section>

        <section className="space-y-2.5">
          <h3 className="text-[17px] font-bold leading-snug">{t("edit.add")}</h3>
          <p className="max-w-[64ch] text-[14.5px] text-muted-foreground">{t(full ? "edit.full" : "edit.addHint", { count: MAX_APPROVERS })}</p>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-2 @[420px]:grid-cols-2" data-testid="add-roles">
            {APPROVER_ROLES.map((role) => {
              const one: Approver = { role }, inIt = step.who.some((other) => sameApprover(other, one))
              return (
                <button key={role} type="button" data-crm-color-role="toggle" data-testid={`add-${role}`} aria-pressed={inIt} disabled={!inIt && full} onClick={() => onSteps(withApprover(steps, index, one))} className={cn(CHOICE, "flex min-h-[58px] items-center gap-3 rounded-2xl px-3 py-2")}>
                  <Faces one={one} people={people} small ring="ring-card" />
                  <span className="min-w-0"><b className="block text-[14.5px] font-semibold leading-tight">{words.name(one)}</b><small className={cn("block text-[13px] leading-snug text-muted-foreground", !decidersOf(one, people).length && "font-medium text-amber-800 dark:text-amber-300")}>{words.behind(one)}</small></span>
                </button>
              )
            })}
          </div>
          {people.length > MANY && <input type="search" aria-label={t("edit.find")} placeholder={t("edit.find")} value={search} onChange={(event) => setSearch(event.target.value)} className="min-h-[44px] w-full rounded-xl border bg-card px-3.5 text-[15px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />}
          <div className="flex flex-wrap gap-2" data-testid="add-people">
            {(people.length > MANY && !search.trim() ? people.filter((person) => step.who.some((one) => "userId" in one && one.userId === person.id)) : found).slice(0, 24).map((person) => {
              const one: Approver = { userId: person.id }, inIt = step.who.some((other) => sameApprover(other, one))
              return <button key={person.id} type="button" data-crm-color-role="toggle" aria-pressed={inIt} disabled={!inIt && full} onClick={() => onSteps(withApprover(steps, index, one))} className={cn(CHOICE, "inline-flex min-h-[44px] items-center gap-2.5 rounded-full py-1 pl-1 pr-4 text-[14.5px] font-semibold")}><Faces one={one} people={people} small ring="ring-card" />{person.name}</button>
            })}
          </div>
        </section>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={onClose} data-testid="step-done"><Check aria-hidden />{t("edit.done")}</Button>
        {steps.length > 1 && <Button type="button" variant="ghost" onClick={() => onSteps(withoutStep(steps, index))} data-testid="step-remove">{t("edit.remove")}</Button>}
      </div>
    </div>
  )
}
