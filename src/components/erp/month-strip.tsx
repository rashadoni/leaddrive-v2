"use client"

/** Six months in a row with what each of them is (ERP cards 039, 044): the open one is outlined, the arrows bring the earlier and the later ones. */
import { useEffect, useRef, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { GO } from "@/components/erp/payment-parts"
import { useMonthWords } from "@/components/erp/vat-month-parts"
import { monthBy } from "@/lib/erp/vat-offset"
import { cn } from "@/lib/utils"

export interface StripMonth { month: string; state: string; /** What it is, in a word. */ text: string; /** The colour of that word. */ tone: string }
export function MonthStrip({ months, month, now, onPick, testId, disabled = false }: { months: readonly StripMonth[]; month: string; now: string; onPick: (month: string) => void; testId: string; disabled?: boolean }) {
  const t = useTranslations("erpWork.vatMonth")
  const word = useMonthWords(now)
  const strip = useRef<HTMLDivElement>(null)
  // On a phone the strip is wider than the screen: the open month is brought into it.
  useEffect(() => {
    const box = strip.current, on = box?.querySelector<HTMLElement>("[aria-pressed=true]")
    if (box && on) box.scrollLeft = on.offsetLeft - box.offsetLeft - 56
  }, [])
  const first = months[0].month, last = months[months.length - 1].month
  const arrow = (to: string, name: "earlier" | "later", inside: ReactNode) => <button type="button" disabled={disabled} onClick={() => onPick(to)} className={cn("inline-flex min-h-8 items-center gap-1 rounded-lg text-sm font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", GO)} data-testid={`${testId}-${name}`}>{inside}</button>
  return (
    <div>
      <div ref={strip} className="flex gap-2.5 max-sm:-mx-4 max-sm:overflow-x-auto max-sm:px-4 max-sm:pb-1" data-testid={`${testId}-months`}>
        {months.map((one) => (
          <button key={one.month} type="button" aria-pressed={one.month === month} disabled={disabled} onClick={() => { if (one.month !== month) onPick(one.month) }} data-testid={`month-${one.month}`} data-state={one.state}
            className={cn("min-h-16 min-w-0 flex-1 rounded-2xl border-2 px-3.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:min-w-32", one.month === month ? "border-primary bg-primary/8" : "border-transparent bg-muted/60 hover:border-border")}>
            <b className="block break-words leading-snug">{word(one.month, "name", true)}</b><span className={cn("mt-0.5 block text-sm font-semibold leading-tight", one.tone)}>{one.text}</span>
          </button>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between gap-3">
        {arrow(monthBy(first, -1), "earlier", <><ChevronLeft className="size-4" aria-hidden /> {t("earlier")}</>)}
        {last < now.slice(0, 7) && arrow(monthBy(last, 1), "later", <>{t("later")} <ChevronRight className="size-4" aria-hidden /></>)}
      </div>
    </div>
  )
}
