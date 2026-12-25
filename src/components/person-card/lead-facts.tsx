"use client"

/** Who, where from, since when — one strip of cells, each with its sign and, where something can be done, its button. */
import type { ReactNode } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { Fact } from "./facts"
import { FOOT_BUTTON } from "./kit"

export type CellTone = "plain" | "good" | "warn" | "bad" | "teal" | "violet"
const TINT: Record<CellTone, string> = {
  plain: "bg-muted text-muted-foreground",
  good: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  warn: "bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
  bad: "bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  teal: "bg-teal-100 text-teal-800 dark:bg-teal-500/15 dark:text-teal-200",
  violet: "bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300",
}

export function FactCell({ icon, tone = "plain", label, value, sub, action, testId }: { icon: ReactNode; tone?: CellTone; label: ReactNode; value: ReactNode; sub?: ReactNode; action?: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} className="flex min-w-0 items-center gap-3 px-1 py-2.5">
      <span aria-hidden className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-xl [&_svg]:h-5 [&_svg]:w-5", TINT[tone])}>{icon}</span>
      <div className="min-w-0 flex-1">
        <dt className="flex items-center gap-1 text-[13px] leading-snug text-muted-foreground">{label}</dt>
        <dd className="text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{value}{sub && <span className="block text-[13px] font-normal text-muted-foreground">{sub}</span>}</dd>
      </div>
      {action}
    </div>
  )
}

export interface LeadFact extends Fact { icon: ReactNode; tone?: CellTone }

export function LeadFacts({ facts, onAdd, children }: { facts: readonly LeadFact[]; onAdd?: () => void; /** More cells that read their own data. */ children?: ReactNode }) {
  const t = useTranslations("personCard")
  const shown = facts.filter((fact) => fact.value || (fact.add && onAdd))
  return (
    <section data-testid="card-facts" aria-label={t("facts.title")} className="rounded-[22px] bg-card px-4 py-2.5 shadow-[0_1px_2px_rgb(40_25_10/0.07),0_18px_34px_-26px_rgb(40_25_10/0.5)] dark:border dark:shadow-none sm:px-5">
      <dl className="grid gap-x-8 @[640px]:grid-cols-2 @[1000px]:grid-cols-3">
        {shown.map((fact) => (
          <FactCell
            key={fact.label} icon={fact.icon} tone={fact.value ? fact.tone : "warn"} label={fact.label} sub={fact.value ? fact.sub : undefined}
            value={fact.value || <span className="font-normal text-muted-foreground">{t("facts.missing")}</span>}
            action={!fact.value ? <Button variant="outline" size="sm" className={FOOT_BUTTON} onClick={onAdd}>{t("facts.write")}</Button> : fact.action ? <Button variant="outline" size="sm" className={FOOT_BUTTON} onClick={fact.action.run}>{fact.action.label}</Button> : undefined}
          />
        ))}
        {children}
      </dl>
    </section>
  )
}
