"use client"

/** «Büdcələr»: every department with what it may still spend; the whole on top. One look answers «can we buy it?». */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ChevronRight, Download, Loader2, Plus, RotateCw, Upload } from "lucide-react"
import { HelpButton } from "@/components/help/help-button"
import { BLOCK, Badge, Picture, Pill } from "@/components/erp/work-parts"
import { HERO, LIGHT, QUIET, sumText, useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { BudgetRow, Department } from "@/lib/procurement/budget/store"
import { BudgetFile } from "./file"
import { BUDGETS_ADDRESS, LEGEND, Scale, StateTag, budgetRequest, usePeriod } from "./parts"

export interface BudgetsAnswer { budgets: BudgetRow[]; today: string; currency: string; departments: Department[]; categories: string[]; mayWrite: boolean }

export function BudgetBoard() {
  const t = useTranslations("procurement.budgets"), locale = useLocale()
  const [all, setAll] = useState(false)
  const [data, setData] = useState<BudgetsAnswer | null>(null), [failed, setFailed] = useState(false), [fileOpen, setFileOpen] = useState(false)
  const reads = useRef(0)
  const load = useCallback(() => {
    const read = ++reads.current
    budgetRequest<BudgetsAnswer>(`/budgets${all ? "?all=1" : ""}`).then((next) => { if (read === reads.current) { setData(next); setFailed(false) } }, () => { if (read === reads.current) setFailed(true) })
  }, [all])
  useEffect(() => { load() }, [load])

  const now = (data?.budgets ?? []).filter((one) => one.status === "open" && data && one.start <= data.today && data.today <= one.end && one.currency === data.currency)
  const sum = (key: "amount" | "asked" | "promised" | "spent" | "free") => now.reduce((total, one) => total + one[key], 0)
  const whole = { amount: sum("amount"), asked: sum("asked"), promised: sum("promised"), spent: sum("spent"), free: sum("free"), currency: data?.currency ?? "AZN", state: "ok" as const }
  const groups = [...new Map((data?.budgets ?? []).map((one) => [one.department.id, one.department])).values()].sort((a, b) => a.name.localeCompare(b.name, locale))
  const trouble = now.filter((one) => one.state === "over" || one.state === "low").length

  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="budgets-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5"><Picture name="cash" from="accounting" size="lg" /><div className="min-w-0"><h1 className="text-2xl font-extrabold leading-tight">{t("title")}</h1><p className="text-muted-foreground">{t("about")}</p></div></div>
        <HelpButton slug="procurement-budgets" variant="label" />
      </div>
      {failed ? (
        <div className={cn(BLOCK, "grid justify-items-center gap-3 py-10 text-center")} data-testid="budgets-failed"><p className="text-muted-foreground">{t("failed")}</p><Button variant="outline" className="h-11 rounded-xl" onClick={load}><RotateCw className="mr-2 size-4" />{t("again")}</Button></div>
      ) : !data ? <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div> : !data.budgets.length && !all ? (
        <section className={cn(BLOCK, "grid gap-5 @[760px]:grid-cols-3")} data-testid="budgets-empty">
          <div className="@[760px]:col-span-3"><h2 className="text-xl font-bold">{t("first.title")}</h2><p className="max-w-[70ch] text-muted-foreground">{t("first.text")}</p></div>
          {(["give", "take", "warn"] as const).map((one, index) => <div key={one} className="flex items-start gap-3 rounded-2xl bg-muted/60 p-3.5"><Picture name={["accounting/cash", "kabinet/approvals", "warehouse/low"][index]} /><div><b className="block leading-snug">{t(`first.${one}.name`)}</b><span className="text-sm text-muted-foreground">{t(`first.${one}.text`)}</span></div></div>)}
          {data.mayWrite ? <div className="flex flex-wrap gap-2.5 @[760px]:col-span-3"><Button asChild className="h-12 rounded-xl px-5 text-base"><Link href={`${BUDGETS_ADDRESS}/new`} data-testid="budget-new"><Plus className="mr-2 size-5" />{t("new")}</Link></Button><Button variant="outline" className="h-12 rounded-xl" onClick={() => setFileOpen(true)} data-testid="budgets-upload"><Upload className="mr-2 size-4" />{t("upload")}</Button></div> : <p className="text-sm text-muted-foreground @[760px]:col-span-3">{t("askManager")}</p>}
        </section>
      ) : (
        <>
          <section className={HERO} data-testid="budgets-hero">
            <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,320px)] @[760px]:gap-8 @[760px]:p-6">
              <div className="grid content-start gap-3">
                <p className="text-[#dcc9ba]">{t("freeNow")}</p>
                <p className={cn("text-[34px] font-bold leading-none tracking-tight tabular-nums @[760px]:text-[42px]", whole.free < 0 && "text-[#ffb3a8]")} data-testid="budgets-free">{sumText(whole.free, whole.currency, locale)}</p>
                <Scale of={whole} thick />
                <p className="text-[#dcc9ba]">{trouble ? t("trouble", { count: trouble }) : now.length ? t("calm") : t("noneNow")}</p>
                {data.mayWrite && <div className="mt-1 flex flex-wrap gap-2.5"><Link href={`${BUDGETS_ADDRESS}/new`} className={cn(LIGHT, "max-[480px]:w-full")} data-testid="budget-new"><Plus aria-hidden />{t("new")}</Link><button type="button" className={QUIET} onClick={() => setFileOpen(true)} data-testid="budgets-upload"><Upload aria-hidden />{t("upload")}</button></div>}
              </div>
              <dl className="grid content-center gap-2.5 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0">
                <div className="flex justify-between gap-3"><dt className="text-[#dcc9ba]">{t("given")}</dt><dd className="font-semibold tabular-nums">{sumText(whole.amount, whole.currency, locale)}</dd></div>
                {LEGEND.map(([key, colour]) => <div key={key} className="flex justify-between gap-3"><dt className="flex items-center gap-2 text-[#dcc9ba]"><span className={cn("size-3 rounded-full", colour)} aria-hidden />{t(key)}</dt><dd className="font-semibold tabular-nums">{sumText(whole[key], whole.currency, locale)}</dd></div>)}
              </dl>
            </div>
          </section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-2" role="group"><Pill on={!all} onPress={() => setAll(false)} testId="budgets-open">{t("tabs.open")}</Pill><Pill on={all} onPress={() => setAll(true)} testId="budgets-all">{t("tabs.all")}</Pill></div>
            <Button variant="outline" asChild className="h-10 rounded-xl"><a href={`/api/v1/procurement/budgets/file?lang=${locale}`} data-testid="budgets-download"><Download className="mr-2 size-4" />Excel</a></Button>
          </div>
          <div className="grid items-start gap-4 @[900px]:grid-cols-2">
            {groups.map((one) => <DepartmentBlock key={one.id} department={one} budgets={data.budgets.filter((row) => row.department.id === one.id)} />)}
          </div>
        </>
      )}
      <BudgetFile open={fileOpen} onOpenChange={setFileOpen} currency={data?.currency ?? "AZN"} onMade={load} />
    </div>
  )
}

function DepartmentBlock({ department, budgets }: { department: Department; budgets: BudgetRow[] }) {
  return (
    <section className={cn(BLOCK, "min-w-0")} data-testid="budget-department">
      <div className="mb-1 flex items-center gap-3"><Badge name={department.name} round /><h2 className="min-w-0 text-lg font-bold leading-tight [overflow-wrap:anywhere]">{department.name}</h2></div>
      <ul className="divide-y">{budgets.map((one) => <li key={one.id}><BudgetLine budget={one} /></li>)}</ul>
    </section>
  )
}

function BudgetLine({ budget }: { budget: BudgetRow }) {
  const t = useTranslations("procurement.budgets"), locale = useLocale(), period = usePeriod(), { day } = useCardDays()
  return (
    <Link href={`${BUDGETS_ADDRESS}/${budget.id}`} data-testid={`budget-${budget.id}`} className="-mx-2 grid gap-2 rounded-xl px-2 py-3.5 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1"><b className="min-w-0 [overflow-wrap:anywhere]">{budget.category || t("anything")}</b><span className="text-sm text-muted-foreground">{period(budget.start, budget.end)}</span><span className="ml-auto flex items-center gap-1"><StateTag state={budget.state} /><ChevronRight className="size-5 text-muted-foreground" aria-hidden /></span></span>
      <Scale of={budget} />
      <span className="flex flex-wrap justify-between gap-x-4 text-sm"><span className={cn("font-semibold tabular-nums", budget.free < 0 && "text-red-700 dark:text-red-300")}>{budget.free < 0 ? t("overBy", { sum: sumText(-budget.free, budget.currency, locale) }) : t("freeOf", { free: sumText(budget.free, budget.currency, locale), all: sumText(budget.amount, budget.currency, locale) })}</span>{budget.endsOn && <span className="text-amber-800 dark:text-amber-300" data-testid="budget-ends">{t("endsOn", { day: day(budget.endsOn) })}</span>}</span>
    </Link>
  )
}
