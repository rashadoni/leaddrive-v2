"use client"

/**
 * «Təsdiq limitləri» (owner 2026-12-29: «этот раздел выглядит ужасным»; docs/mockups/approval-limits — «Давай, строй»): the rule in
 * one sentence, a sum to try on the ruler, the steps with the people who decide. An administrator changes; the rest look.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useSession } from "next-auth/react"
import { AlertTriangle, ArrowRight, CircleHelp, Loader2, Pencil, Plus } from "lucide-react"
import { toast } from "sonner"
import { HelpButton } from "@/components/help/help-button"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { OnlyApproved } from "@/components/procurement/supplier-card/only-approved"
import { TenderFrom } from "@/components/procurement/tender/tender-from"
import { HERO, PANEL } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { getCurrencySymbol } from "@/lib/currency"
import { isAdmin, type Role } from "@/lib/permissions"
import { holeOf, ladderOf, MAX_STEPS, READY_LADDERS, rulesOf, sameLadder, samplesOf, stepOf, withStep, type LadderStep } from "@/lib/procurement/approval-ladder"
import { cn } from "@/lib/utils"
import { StepEditor } from "./step-editor"
import { emptyStep, TryOrder } from "./try-order"
import { Faces, Stair, useLimitWords, type LimitsAnswer } from "./words"

const API = "/api/v1/procurement/settings"
const NOTHING: LimitsAnswer = { approvalRules: [], currency: "AZN", people: [], missing: [], recent: null, tenderFrom: null, onlyApprovedSuppliers: false }

/** A stair of one, two or three steps with the people on it. */
const ReadyPicture = ({ count }: { count: number }) => {
  const width = 210 / count
  return (
    <svg viewBox="0 0 220 104" className="h-[104px] w-full" aria-hidden>
      {Array.from({ length: count }, (_, index) => {
        const height = (index + 1) * (88 / count), left = 5 + index * width
        return (
          <g key={index}>
            <rect x={left + 2} y={98 - height} width={width - 4} height={height} rx={9} className={["fill-[#ffe3cd] dark:fill-[#5a3a22]", "fill-[#ffc093] dark:fill-[#94531f]", "fill-[#f58a43] dark:fill-[#d0601c]"][index]} />
            {Array.from({ length: index + 1 }, (_, person) => <circle key={person} cx={left + width / 2 + (person - index / 2) * 19} cy={98 - height + 17} r={8} className="fill-white dark:fill-[#201c19]" />)}
          </g>
        )
      })}
    </svg>
  )
}

export function LimitsBoard() {
  const { data: session } = useSession()
  const mayEdit = isAdmin(((session?.user as { role?: string } | undefined)?.role || "viewer") as Role)
  const [held, setHeld] = useState<LimitsAnswer | null>(null)
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState<LadderStep[]>([])
  const [steps, setSteps] = useState<LadderStep[]>([])
  const [sum, setSum] = useState(0)
  const [open, setOpen] = useState<number | null>(null)
  const [guide, setGuide] = useState(false)
  const [saving, setSaving] = useState(false)
  const editor = useRef<HTMLDivElement>(null)
  const answer = held ?? NOTHING, { people, recent, currency } = answer
  const words = useLimitWords(answer), { t } = words
  const dirty = mayEdit && !sameLadder(steps, saved)
  const guard = useLeaveGuard(dirty)

  const read = useCallback(async () => {
    try {
      const response = await fetch(API, { cache: "no-store" })
      if (!response.ok) throw new Error(String(response.status))
      const { data } = await response.json() as { data: LimitsAnswer }
      const ladder = ladderOf(data.approvalRules)
      setHeld(data); setSaved(ladder); setSteps(ladder); setOpen(null); setFailed(false)
      setSum(samplesOf(ladder)[Math.min(1, samplesOf(ladder).length - 1)])
    } catch { setFailed(true) }
  }, [])
  useEffect(() => { void read() }, [read])

  const change = (next: LadderStep[], tried?: number) => {
    // A step taken away closes its questions: the numbers of the others have moved.
    if (next.length < steps.length) setOpen(null)
    setSteps(next)
    if (tried !== undefined) setSum(tried)
  }
  const openStep = (index: number | null) => {
    setOpen(index)
    if (index !== null) requestAnimationFrame(() => editor.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }))
  }
  const add = () => { const next = withStep(steps, people), last = next.length - 1; setSteps(next); setSum(samplesOf(next)[last]); openStep(last) }

  const save = async () => {
    setSaving(true)
    try {
      const response = await fetch(API, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approvalRules: rulesOf(steps) }) })
      const body = await response.json().catch(() => ({})) as { code?: string }
      if (!response.ok) { toast.error(t(body.code === "UNKNOWN_USER" ? "refused.person" : body.code === "INVALID_RULES" ? "refused.rules" : response.status === 403 ? "adminOnly" : "refused.other")); return }
      setSaved(steps); setOpen(null)
      toast.success(t("savedNow"))
    } catch { toast.error(t("refused.other")) } finally { setSaving(false) }
  }

  if (failed) return <div className="space-y-4 p-6"><p className="font-medium">{t("notRead")}</p><Button type="button" variant="outline" onClick={() => void read()}>{t("readAgain")}</Button></div>
  if (!held) return <div className="flex justify-center py-24" role="status" aria-label={t("reading")}><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden /></div>

  const empty = emptyStep(steps, people), hole = empty < 0 ? null : holeOf(steps[empty], people)
  const counts = recent && steps.length ? steps.map((_, index) => recent.filter((one) => stepOf(steps, one) === index).length) : null

  return (
    <div className="@container min-w-0">
      <div className="mx-auto grid max-w-[1240px] grid-cols-[minmax(0,1fr)] gap-4 p-1 pb-16 @[640px]:p-2">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="text-[25px] font-extrabold leading-tight tracking-tight">{t("title")}</h1>
          <HelpButton slug="procurement-settings" variant="label" />
          <Button type="button" variant="ghost" aria-expanded={guide} onClick={() => setGuide((now) => !now)} className="ml-auto" data-testid="limits-guide"><CircleHelp aria-hidden />{t("guide.open")}</Button>
        </header>
        {!mayEdit && <p className="text-[15px] text-muted-foreground" data-testid="limits-read-only">{t("adminOnly")}</p>}
        {guide && (
          <section className={cn(PANEL, "grid gap-x-8 gap-y-3 p-5 @[800px]:grid-cols-3")}>
            {(["sum", "own", "new"] as const).map((one) => <div key={one}><b className="block font-semibold">{t(`guide.${one}.title`)}</b><p className="text-sm leading-relaxed text-muted-foreground">{t(`guide.${one}.text`, { currency: getCurrencySymbol(currency) })}</p></div>)}
          </section>
        )}

        <section className={cn(HERO, "grid grid-cols-[minmax(0,1fr)] gap-6 p-5 @[640px]:px-[30px] @[640px]:py-7")} data-testid="limits-rule">
          <div>
            <h2 className="max-w-[24em] text-balance text-[25px] font-extrabold leading-[1.16] tracking-[-0.025em] @[640px]:text-[32px]">{words.rule(steps)}</h2>
            {!steps.length && mayEdit && <p className="mt-2 max-w-[62ch] text-[#dcc9ba]">{t("rule.noneHint")}</p>}
          </div>
          {steps.length > 0 && <TryOrder steps={steps} people={people} sum={sum} onSum={setSum} words={words} />}
        </section>

        {hole && (
          <section role="status" data-testid="limits-hole" className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3.5 gap-y-2.5 rounded-[18px] bg-amber-100 px-[18px] py-3.5 text-amber-950 dark:bg-amber-950/60 dark:text-amber-100 @[640px]:grid-cols-[auto_minmax(0,1fr)_auto]">
            <AlertTriangle className="h-5 w-5" aria-hidden />
            <p className="text-[14.5px] leading-snug">
              <b className="font-semibold">{"role" in hole ? t("hole.role", { role: words.name(hole) }) : t("hole.person", { name: words.name(hole) })}</b>{" "}
              {empty === 0 ? t("hole.every") : t.rich("hole.above", { sum: words.sum(steps[empty].from), nw: (part) => <span className="whitespace-nowrap">{part}</span> })}
            </p>
            {mayEdit && <Button type="button" variant="outline" onClick={() => openStep(empty)} className="col-span-2 @[640px]:col-span-1">{t("hole.choose")}</Button>}
          </section>
        )}

        {steps.length > 0 ? (
          <section className={cn(PANEL, "px-4 pb-4 pt-1.5 @[640px]:px-[22px]")} data-testid="limits-steps">
            {steps.map((step, index) => (
              <div key={index} className="border-t first:border-t-0" ref={open === index ? editor : undefined}>
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2.5 py-4 @[900px]:grid-cols-[minmax(0,238px)_minmax(0,1fr)_minmax(0,9rem)_auto]" data-testid={`limit-step-${index}`}>
                  <div className="flex min-w-0 items-center gap-3.5">
                    <Stair at={index} of={steps.length} />
                    <div className="min-w-0"><b className="block text-lg font-bold leading-tight tracking-tight">{words.range(steps, index)}</b><small className="block text-[13.5px] text-muted-foreground">{t("approvals", { n: String(step.who.length) })}</small></div>
                  </div>
                  <ol className="col-span-2 row-start-2 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-2 @[900px]:col-span-1 @[900px]:row-start-auto">
                    {step.who.map((one, at) => (
                      <li key={at} className="flex min-w-0 items-center gap-2.5">
                        {at > 0 && <ArrowRight className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden />}
                        <span className={cn("flex min-h-[44px] min-w-0 items-center gap-2.5 rounded-full py-1 pl-1 pr-4", holeOf({ from: 0, who: [one] }, people) ? "bg-amber-100 dark:bg-amber-950/60" : "bg-muted/70")}>
                          <Faces one={one} people={people} small ring="ring-muted" />
                          <span className="min-w-0"><b className="block text-[14.5px] font-semibold leading-tight">{words.name(one)}</b><small className="block text-[13px] leading-snug text-muted-foreground">{words.behind(one)}</small></span>
                        </span>
                      </li>
                    ))}
                  </ol>
                  {counts ? <p className="hidden @[900px]:block" data-testid={`limit-count-${index}`}><b className="block text-lg font-bold leading-tight tabular-nums">{counts[index]}</b><small className="text-[13.5px] text-muted-foreground">{t("orders", { count: counts[index] })}</small></p> : <span className="hidden @[900px]:block" />}
                  {mayEdit && <Button type="button" variant={open === index ? "selected" : "outline"} aria-expanded={open === index} onClick={() => openStep(open === index ? null : index)} className="row-start-1 col-start-2 @[900px]:col-start-4" data-testid={`limit-edit-${index}`}><Pencil aria-hidden />{t("change")}</Button>}
                </div>
                {mayEdit && open === index && <StepEditor key={index} steps={steps} index={index} people={people} recent={recent} currency={currency} words={words} onSteps={change} onClose={() => openStep(null)} />}
              </div>
            ))}
            {mayEdit && steps.length < MAX_STEPS && <button type="button" onClick={add} data-testid="limit-add" className="mt-1 flex min-h-[54px] w-full items-center gap-2.5 rounded-2xl border-[1.5px] border-dashed px-[18px] text-left text-[15px] font-semibold transition-colors hover:border-orange-700 hover:text-orange-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:text-orange-300"><Plus className="h-5 w-5 shrink-0" aria-hidden />{t("add")}</button>}
          </section>
        ) : mayEdit && (
          <section className="grid gap-3.5 @[820px]:grid-cols-3" data-testid="limits-ready">
            {READY_LADDERS.map((ready, index) => (
              <button key={index} type="button" data-testid={`ready-${index + 1}`} onClick={() => { setSteps(ready.map((step) => ({ ...step, who: [...step.who] }))); setSum(samplesOf(ready)[Math.min(1, ready.length)] ?? 300) }} className={cn(PANEL, "grid content-start gap-3 p-5 text-left transition-shadow hover:ring-2 hover:ring-[#c8450c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
                <ReadyPicture count={index + 1} />
                <b className="text-lg font-bold leading-snug tracking-tight">{t(`ready.${index + 1}.title`)}</b>
                <span className="text-[14.5px] leading-relaxed text-muted-foreground">{t(`ready.${index + 1}.text`, { low: words.sum(1000), high: words.sum(10_000) })}</span>
              </button>
            ))}
          </section>
        )}

        {/* The page's other two rules: each saves itself with its own press. As tall as each other, their buttons not stretched. */}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @[820px]:grid-cols-2 [&>section]:content-start">
          <TenderFrom value={answer.tenderFrom} currency={currency} canEdit={mayEdit} onSaved={(tenderFrom) => setHeld((now) => now && { ...now, tenderFrom })} />
          <OnlyApproved value={answer.onlyApprovedSuppliers} canEdit={mayEdit} onSaved={(onlyApprovedSuppliers) => setHeld((now) => now && { ...now, onlyApprovedSuppliers })} />
        </div>

        {dirty && (
          <div role="status" data-testid="limits-unsaved" className="sticky bottom-3.5 z-20 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[18px] border bg-card py-3 pl-5 pr-3.5 shadow-[0_24px_44px_-20px_rgb(40_25_10/0.6)]">
            <p className="min-w-[12rem] flex-1 font-semibold">{t("unsaved")}</p>
            <Button type="button" variant="ghost" disabled={saving} onClick={() => { setSteps(saved); setOpen(null); setSum(samplesOf(saved)[Math.min(1, samplesOf(saved).length - 1)]) }}>{t("undo")}</Button>
            <Button type="button" disabled={saving} onClick={() => void save()} data-testid="limits-save">{saving && <Loader2 className="animate-spin" aria-hidden />}{t(saving ? "saving" : "save")}</Button>
          </div>
        )}
      </div>
      <LeaveGuardDialog guard={guard} />
    </div>
  )
}
