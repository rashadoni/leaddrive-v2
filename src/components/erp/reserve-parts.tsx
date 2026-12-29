"use client"

/** The pieces «Отложить для клиента» is put together from (ERP card 047f; the owner's drawing docs/mockups/erp-reserve): the shelf shared among customers, the day it is kept until. */
import { useTranslations } from "next-intl"
import { withUnit } from "@/components/erp/production-parts"
import { useDays } from "@/components/erp/work-parts"
import { Input } from "@/components/ui/input"
import { dayAfter, daysLeft, RESERVE_CHOICES, untilProblem } from "@/lib/erp/reserve"
import { cn } from "@/lib/utils"

const KEPT = "bg-[repeating-linear-gradient(135deg,#ea580c_0_7px,#f58a4b_7px_14px)]"
const share = (quantity: string) => Math.max(0, Number(quantity))
/** One shelf: dark — this customer's, striped — the others', green — anybody's. */
export function KeptBar({ mine = "0", others, free, unit, words = true, big = false }: { mine?: string; others: string; free: string; unit: string; words?: boolean; big?: boolean }) {
  const t = useTranslations("erpWork.reserve")
  const parts = [["mine", mine, "bg-stone-800 dark:bg-stone-200"], ["others", others, KEPT], ["free", free, "bg-emerald-600"]] as const
  const total = parts.reduce((sum, [, quantity]) => sum + share(quantity), 0)
  return (
    <div className="min-w-0" data-testid="kept-bar">
      <div className={cn("flex w-full gap-0.5 overflow-hidden bg-muted", big ? "h-11 rounded-xl" : "h-5 rounded-lg")} aria-hidden>
        {total > 0 && parts.map(([key, quantity, colour]) => (share(quantity) > 0 ? <span key={key} className={cn("block h-full min-w-1 rounded-[3px]", colour)} style={{ width: `${(share(quantity) / total) * 100}%` }} /> : null))}
      </div>
      {words && (
        <div className="mt-1.5 flex flex-wrap gap-x-3.5 gap-y-0.5 text-[0.82rem] font-medium text-muted-foreground">
          {parts.map(([key, quantity, colour]) => (share(quantity) > 0 || key === "free" ? <span key={key} className="inline-flex items-center gap-1.5 whitespace-nowrap"><span className={cn("size-2.5 rounded-[3px]", colour)} aria-hidden />{t(`bar.${key}`)} <b className="font-semibold tabular-nums text-foreground">{withUnit(quantity, unit)}</b></span> : null))}
        </div>
      )}
    </div>
  )
}

/** «На сколько отложить?»: three days, a week — or a day of the calendar, no later than the company allows. */
export function DayChoice({ today, most, value, onChange }: { today: string; most: number; value: string; onChange: (day: string) => void }) {
  const t = useTranslations("erpWork.reserve")
  const { day } = useDays()
  const choices = RESERVE_CHOICES.filter((days) => days <= most)
  // A company that keeps goods for two days has no button of a week: its longest is offered.
  const shown = choices.length ? choices : [most]
  const problem = value ? untilProblem(today, value, most) : null
  return (
    <div>
      <div className="grid grid-cols-2 gap-2.5 @[34rem]:grid-cols-4" role="group" aria-label={t("howLong")}>
        {shown.map((days) => {
          const until = dayAfter(today, days), on = value === until
          return (
            <button key={days} type="button" aria-pressed={on} onClick={() => onChange(until)} data-testid={`keep-${days}`} className={cn("rounded-2xl border-2 bg-card px-2 py-2.5 text-center font-bold leading-snug focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "border-primary bg-primary/10" : "border-border hover:border-foreground/30")}>
              {t("days", { days })}<span className="block text-[0.82rem] font-medium text-muted-foreground">{t("untilDay", { day: day(until) })}</span>
            </button>
          )
        })}
        <label className={cn("grid content-center gap-1 rounded-2xl border-2 bg-card px-3 py-2 text-center text-[0.82rem] font-medium text-muted-foreground", value && !shown.some((days) => dayAfter(today, days) === value) ? "border-primary bg-primary/10" : "border-border")}>
          {t("otherDay")}
          <Input type="date" className="h-8 w-full min-w-0 border-0 bg-transparent px-0 text-center text-sm font-bold text-foreground shadow-none" value={value} min={today} max={dayAfter(today, most)} onChange={(event) => onChange(event.target.value)} data-testid="keep-until" />
        </label>
      </div>
      {problem && <p className="mt-2 text-sm font-semibold text-red-700 dark:text-red-300" role="alert" data-testid="problem-until">{t(`problems.${problem}`, { days: most })}</p>}
    </div>
  )
}

/** «ещё 8 дней», «кончается завтра». */
export function useLeft(today: string) {
  const t = useTranslations("erpWork.reserve")
  return (until: string) => { const left = daysLeft(today, until); return left <= 0 ? t("lastDay") : left === 1 ? t("lastTomorrow") : t("left", { days: left }) }
}
