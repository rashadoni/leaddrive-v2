"use client"

import type { MonthFigure } from "@/lib/reports/sales-figures"
import { cn } from "@/lib/utils"
import { useHomeWords } from "./home-words"

const monthText = (month: string) => `${month.slice(5)}.${month.slice(2, 4)}`

/** Won by month and what is expected ahead. A month with won deals opens them. */
export function HomeSales({ months, currentMonth, currency, onMonth }: { months: MonthFigure[]; currentMonth: string; currency: string; onMonth: (month: string, won: number) => void }) {
  const { t, money } = useHomeWords(currency)
  const highest = Math.max(...months.map((row) => row.won + row.expected), 1)
  return (
    <div>
      <div className="flex h-56 items-end gap-1 @[560px]:gap-1.5">
        {months.map((row) => {
          const said = [monthText(row.month), row.won > 0 && `${t("won")}: ${money(row.won)}`, row.expected > 0 && `${t("expected")}: ${money(row.expected)}`].filter(Boolean).join(", ")
          return (
            <button
              key={row.month} type="button" data-month={row.month} aria-label={said} title={said} disabled={row.won <= 0}
              onClick={() => onMonth(row.month, row.won)}
              className="flex h-full min-w-0 flex-1 flex-col justify-end rounded-md enabled:hover:bg-muted"
            >
              {row.expected > 0 && <span className="block rounded-t border-[1.5px] border-b-0 border-dashed border-primary bg-primary/10" style={{ height: `${(row.expected / highest) * 100}%` }} />}
              {row.won > 0 && <span className={cn("block bg-foreground", row.expected <= 0 && "rounded-t")} style={{ height: `${(row.won / highest) * 100}%` }} />}
            </button>
          )
        })}
      </div>
      <div className="mt-2 flex gap-1 text-center text-[10px] text-muted-foreground @[560px]:gap-1.5 @[560px]:text-xs" aria-hidden="true">
        {months.map((row) => <span key={row.month} className={cn("min-w-0 flex-1", row.month === currentMonth && "font-bold text-foreground")}>{monthText(row.month)}</span>)}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-3.5 rounded-sm bg-foreground" />{t("won")}</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-3.5 rounded-sm border border-dashed border-primary bg-primary/10" />{t("expected")}</span>
      </div>
    </div>
  )
}
