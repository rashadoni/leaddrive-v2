"use client"

import type { ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { PANEL } from "@/components/invoices/board/kit"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"
import { dayOf } from "./model"

/** A white block of the card. */
export function Block({ title, side, children, className, testId, id }: { title: ReactNode; side?: ReactNode; children?: ReactNode; className?: string; testId?: string; id?: string }) {
  return (
    <section id={id} data-testid={testId} className={cn(PANEL, "min-w-0 p-4 @[640px]:p-5", className)}>
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h2 className="text-[17px] font-bold leading-tight">{title}</h2>
        {side}
      </div>
      {children && <div className="mt-3">{children}</div>}
    </section>
  )
}

/** Days as this card says them: «30 декабря», with the year only when it is another one; a moment — «сегодня, 09:05». */
export function useCardDays() {
  const locale = useLocale()
  const t = useTranslations("tasks.card")
  const day = (value: string | null | undefined): string => {
    if (!value) return ""
    // A due day is a day, not a moment: it must not slip to the day before in another time zone.
    const date = new Date(`${dayOf(value)}T12:00:00`)
    return formatDate(date, locale, { day: "numeric", month: "long", ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) })
  }
  const moment = (value: string): string => {
    const date = new Date(value)
    const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
    const same = (shift: number) => { const other = new Date(); other.setDate(other.getDate() + shift); return other.toDateString() === date.toDateString() }
    return same(0) ? t("todayAt", { time }) : same(-1) ? t("yesterdayAt", { time }) : `${day(value)}, ${time}`
  }
  return { day, moment }
}
