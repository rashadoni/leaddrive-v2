"use client"

/** «Nə vaxt yazılsın?»: the days around the due day on one line, each moved by a press (docs/mockups/whatsapp-reminders). */
import { Bell, Flag, Minus, Plus, X } from "lucide-react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { addDays, PLAN_FAR, PLAN_MAX_STEPS } from "@/lib/invoices/reminder-plan"
import { cn } from "@/lib/utils"
import { useInvoiceWords } from "../board/kit"
import { CardWidget } from "../card/card-widgets"

const STEP = "grid h-9 w-9 place-items-center rounded-[10px] border bg-card hover:border-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 [&_svg]:h-4 [&_svg]:w-4"

export function WhenLine({ days, dueOn, disabled, onChange }: { days: number[]; dueOn: string; disabled: boolean; onChange: (days: number[]) => void }) {
  const t = useTranslations("invoiceWhatsapp.when")
  const { day } = useInvoiceWords()
  // A day moved over a neighbour passes it: two reminders never stand on one day.
  const move = (from: number, by: 1 | -1) => {
    let next = from + by
    while (days.includes(next)) next += by
    if (Math.abs(next) <= PLAN_FAR) onChange(days.map((one) => (one === from ? next : one)).sort((a, b) => a - b))
  }
  const add = () => { let next = Math.max(...days, 0) + 7; if (next > PLAN_FAR) { next = PLAN_FAR; while (days.includes(next)) next -= 1 } onChange([...days, next].sort((a, b) => a - b)) }
  const stops: (number | "due")[] = [...days.filter((one) => one < 0), "due", ...days.filter((one) => one >= 0)]
  return (
    <CardWidget testId="when-line" icon="/icons/documents/deadline.svg" title={t("title")} action={!disabled && days.length < PLAN_MAX_STEPS ? <Button variant="outline" className="h-10 !rounded-xl" data-testid="when-add" onClick={add}><Plus aria-hidden />{t("add")}</Button> : undefined}>
      <ol className="grid @[640px]:auto-cols-fr @[640px]:grid-flow-col @[640px]:pt-1.5">
        {stops.map((stop, index) => {
          const due = stop === "due"
          return (
            <li key={due ? "due" : stop} data-testid={due ? "when-due" : `when-${stop}`} className={cn(
              "relative grid grid-cols-[46px_minmax(0,1fr)_auto] items-center gap-x-3 py-2 @[640px]:grid-cols-[minmax(0,1fr)] @[640px]:content-start @[640px]:justify-items-center @[640px]:gap-y-1.5 @[640px]:px-1.5 @[640px]:py-0 @[640px]:text-center",
              "before:absolute before:bg-border before:left-[21px] before:w-1 before:top-0 before:bottom-0 @[640px]:before:left-0 @[640px]:before:right-0 @[640px]:before:top-[21px] @[640px]:before:bottom-auto @[640px]:before:h-1 @[640px]:before:w-auto",
              index === 0 && "before:top-1/2 @[640px]:before:left-1/2", index === stops.length - 1 && "before:bottom-1/2 @[640px]:before:right-1/2",
            )}>
              <span aria-hidden className={cn("relative row-span-2 grid h-[46px] w-[46px] place-items-center rounded-full shadow-[0_0_0_5px_hsl(var(--card))] @[640px]:row-span-1 [&_svg]:h-5 [&_svg]:w-5", due ? "bg-foreground text-background" : "bg-orange-50 text-orange-800 dark:bg-[#3b2516] dark:text-orange-300")}>{due ? <Flag /> : <Bell />}</span>
              <b className="col-start-2 text-[15px] font-semibold leading-tight @[640px]:col-start-1">{due ? t("due") : stop < 0 ? t("before", { days: -stop }) : stop > 0 ? t("after", { days: stop }) : t("on")}</b>
              <span className="col-start-2 text-[13.5px] leading-snug text-muted-foreground @[640px]:col-start-1">{due ? t("sample", { day: day(dueOn) }) : day(addDays(dueOn, stop))}</span>
              {!due && !disabled && (
                <span className="col-start-3 row-span-2 row-start-1 flex items-center gap-1 @[640px]:col-start-1 @[640px]:row-span-1 @[640px]:row-start-auto">
                  <button type="button" className={STEP} aria-label={t("earlier")} data-testid="when-earlier" onClick={() => move(stop, -1)}><Minus aria-hidden /></button>
                  <button type="button" className={STEP} aria-label={t("later")} data-testid="when-later" onClick={() => move(stop, 1)}><Plus aria-hidden /></button>
                  {days.length > 1 && <button type="button" className={cn(STEP, "border-transparent bg-transparent text-muted-foreground")} aria-label={t("remove")} data-testid="when-remove" onClick={() => onChange(days.filter((one) => one !== stop))}><X aria-hidden /></button>}
                </span>
              )}
            </li>
          )
        })}
      </ol>
      <p className="text-sm text-muted-foreground">{t("text")}</p>
    </CardWidget>
  )
}
