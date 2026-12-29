"use client"

/** A new budget in three questions: who buys, for which time, how much. What comes of the answers stands beside them. */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, Check, Loader2, Plus } from "lucide-react"
import { toast } from "sonner"
import { BLOCK, Badge, Pill } from "@/components/erp/work-parts"
import { sumText } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { nextPeriod, periodOf, type PeriodKind } from "@/lib/procurement/budget/rules"
import type { Department } from "@/lib/procurement/budget/store"
import type { BudgetsAnswer } from "./board"
import { BUDGETS_ADDRESS, Scale, budgetRequest, useBudgetRefusal, usePeriod } from "./parts"

/** «12 500,50» and «12500.50» are one sum; anything else is not a sum. */
export const readSum = (text: string): number | null => { const clean = text.replace(/[\s\u00a0]/g, "").replace(",", "."); return /^\d+(\.\d{1,2})?$/.test(clean) ? Number(clean) : null }

function Question({ n, title, text, children, testId }: { n: number; title: string; text?: string; children: ReactNode; testId: string }) {
  return (
    <section className={cn(BLOCK, "min-w-0")} data-testid={testId}>
      <div className="mb-3.5 flex items-start gap-3"><span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 font-bold text-orange-800 dark:text-orange-300">{n}</span><div><h2 className="text-lg font-bold leading-tight">{title}</h2>{text && <p className="text-sm text-muted-foreground">{text}</p>}</div></div>
      {children}
    </section>
  )
}

export function NewBudget() {
  const t = useTranslations("procurement.budgets"), locale = useLocale(), router = useRouter(), refusal = useBudgetRefusal(), period = usePeriod()
  const [data, setData] = useState<BudgetsAnswer | null>(null), [failed, setFailed] = useState(false)
  const [department, setDepartment] = useState<Department | null>(null), [adding, setAdding] = useState(false), [name, setName] = useState("")
  const [category, setCategory] = useState(""), [kind, setKind] = useState<PeriodKind>("quarter"), [next, setNext] = useState(false)
  const [amount, setAmount] = useState(""), [onOver, setOnOver] = useState<"ask" | "warn">("ask"), [warnPct, setWarnPct] = useState(80)
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ at: "who" | "sum" | "form"; text: string } | null>(null)
  useEffect(() => { budgetRequest<BudgetsAnswer>("/budgets").then((answer) => { setData(answer); setAdding(!answer.departments.length) }, () => setFailed(true)) }, [])

  const today = data?.today ?? "2026-01-01", current = periodOf(kind, today), days = next ? nextPeriod(current.start, current.end) : current
  const sum = readSum(amount), currency = data?.currency ?? "AZN"
  const save = async () => {
    const fresh = adding ? name.trim() : ""
    if (!department && !fresh) { setProblem({ at: "who", text: t("form.needWho") }); return }
    if (!sum) { setProblem({ at: "sum", text: t("form.needSum") }); return }
    setBusy(true); setProblem(null)
    try {
      const who = department ?? await budgetRequest<Department>("/departments", "POST", { name: fresh })
      const { id } = await budgetRequest<{ id: string }>("/budgets", "POST", { departmentId: who.id, category: category.trim(), start: days.start, end: days.end, amount: sum, warnPct, onOver })
      toast.success(t("form.made"))
      router.push(`${BUDGETS_ADDRESS}/${id}`)
    } catch (error) { setProblem({ at: "form", text: refusal(error) }); setBusy(false) }
  }
  const back = <Link href={BUDGETS_ADDRESS} className="inline-flex min-h-10 items-center gap-1.5 font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden />{t("back")}</Link>
  if (failed || (data && !data.mayWrite)) return <div className="space-y-4 py-4">{back}<p className={BLOCK} data-testid="budget-new-closed">{failed ? t("failed") : t("askManager")}</p></div>
  const said = (at: "who" | "sum" | "form") => problem?.at === at && <p className="mt-2 text-sm font-medium text-destructive" role="alert" data-testid={`budget-problem-${at}`}>{problem.text}</p>
  const who = department?.name ?? (adding ? name.trim() : "")
  return (
    <div className="@container mx-auto w-full max-w-[1200px] space-y-4 py-4" data-testid="budget-new-page">
      {back}
      <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t("form.title")}</h1>
      <div className="grid items-start gap-4 @[900px]:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid min-w-0 gap-4">
          <Question n={1} title={t("form.who")} text={t("form.whoText")} testId="budget-q-who">
            <div className="flex flex-wrap gap-2">
              {data?.departments.map((one) => <Pill key={one.id} on={department?.id === one.id} onPress={() => { setDepartment(one); setAdding(false); setProblem(null) }}>{one.name}</Pill>)}
              {!adding && <Button variant="outline" className="h-10 rounded-full" onClick={() => { setAdding(true); setDepartment(null) }} data-testid="budget-add-department"><Plus className="mr-1.5 size-4" />{t("form.addDepartment")}</Button>}
            </div>
            {adding && <Input autoFocus={Boolean(data?.departments.length)} className="mt-3 h-12 max-w-md text-base" value={name} maxLength={80} placeholder={t("form.departmentName")} aria-label={t("form.departmentName")} onChange={(event) => { setName(event.target.value); setProblem(null) }} data-testid="budget-department-name" />}
            {said("who")}
            <p className="mb-2 mt-5 font-semibold">{t("form.what")}</p>
            <div className="flex flex-wrap gap-2"><Pill on={!category} onPress={() => setCategory("")}>{t("anything")}</Pill>{data?.categories.slice(0, 12).map((one) => <Pill key={one} on={category === one} onPress={() => setCategory(one)}>{one}</Pill>)}</div>
            <Input className="mt-3 h-12 max-w-md text-base" value={category} maxLength={80} placeholder={t("form.whatExample")} aria-label={t("form.what")} onChange={(event) => setCategory(event.target.value)} data-testid="budget-category" />
          </Question>
          <Question n={2} title={t("form.when")} testId="budget-q-when">
            <div className="flex flex-wrap gap-2">{(["month", "quarter", "year"] as const).map((one) => <Pill key={one} on={kind === one} onPress={() => setKind(one)} testId={`budget-kind-${one}`}>{t(`form.kind.${one}`)}</Pill>)}</div>
            <div className="mt-3 grid gap-2.5 @[560px]:grid-cols-2">
              {[current, nextPeriod(current.start, current.end)].map((one, index) => <button key={one.start} type="button" aria-pressed={next === (index === 1)} onClick={() => setNext(index === 1)} data-testid={`budget-when-${index}`} className={cn("min-h-16 rounded-2xl border-2 p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", next === (index === 1) ? "border-primary bg-primary/10" : "border-transparent bg-muted/60 hover:border-border")}><b className="block">{period(one.start, one.end)}</b><span className="text-sm text-muted-foreground">{t(index ? "form.next" : "form.now")}</span></button>)}
            </div>
          </Question>
          <Question n={3} title={t("form.sum")} testId="budget-q-sum">
            <Input inputMode="decimal" className="h-14 max-w-xs text-2xl font-bold tabular-nums" value={amount} placeholder="10 000" aria-label={t("form.sum")} onChange={(event) => { setAmount(event.target.value); setProblem(null) }} data-testid="budget-amount" />
            {said("sum")}
            <p className="mb-2 mt-5 font-semibold">{t("form.over")}</p>
            <div className="grid gap-2.5 @[560px]:grid-cols-2">
              {(["ask", "warn"] as const).map((one) => <button key={one} type="button" aria-pressed={onOver === one} onClick={() => setOnOver(one)} data-testid={`budget-over-${one}`} className={cn("rounded-2xl border-2 p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", onOver === one ? "border-primary bg-primary/10" : "border-transparent bg-muted/60 hover:border-border")}><b className="block">{t(`rule.${one}.name`)}</b><span className="text-sm text-muted-foreground">{t(`rule.${one}.text`)}</span></button>)}
            </div>
            <p className="mb-2 mt-5 font-semibold">{t("form.warnAt")}</p>
            <div className="flex flex-wrap gap-2">{[70, 80, 90].map((one) => <Pill key={one} on={warnPct === one} onPress={() => setWarnPct(one)}>{one}%</Pill>)}</div>
          </Question>
        </div>
        <aside className={cn(BLOCK, "grid gap-3 @[900px]:sticky @[900px]:top-4")} data-testid="budget-preview">
          <p className="text-sm font-semibold text-muted-foreground">{t("form.comes")}</p>
          <div className="flex items-center gap-3"><Badge name={who || "?"} round /><div className="min-w-0"><b className="block [overflow-wrap:anywhere]">{who || t("form.whoEmpty")}</b><span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{category.trim() || t("anything")} · {period(days.start, days.end)}</span></div></div>
          <p className="text-3xl font-extrabold tabular-nums">{sumText(sum ?? 0, currency, locale)}</p>
          <Scale of={{ amount: sum ?? 0, asked: 0, promised: 0, spent: 0, free: sum ?? 0, currency, state: "ok" }} />
          <p className="flex items-start gap-2 text-sm"><Check className="mt-0.5 size-4 shrink-0 text-emerald-700" aria-hidden />{t("form.sayWarn", { sum: sumText(((sum ?? 0) * warnPct) / 100, currency, locale) })}</p>
          <p className="flex items-start gap-2 text-sm"><Check className="mt-0.5 size-4 shrink-0 text-emerald-700" aria-hidden />{t(`rule.${onOver}.says`)}</p>
          {said("form")}
          <Button className="h-12 rounded-xl text-base" disabled={busy || !data} onClick={() => void save()} data-testid="budget-save">{busy && <Loader2 className="mr-2 size-4 animate-spin" />}{t("form.save")}</Button>
        </aside>
      </div>
    </div>
  )
}
