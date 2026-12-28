"use client"

/**
 * The look every record card shares (owner 2026-12-28: «так же обнови карточку…»): the dark band and its buttons, the white
 * block, the way to write a sum and a day. Common code: a card of any product line may take it from here.
 */
import type { ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { getCurrencySymbol } from "@/lib/currency"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"
import { dayOf, numText } from "./numbers"

/** The buttons of the dark band: the light one is what to do now, the quiet ones stand beside it. */
const BAND = "inline-flex min-h-[50px] items-center justify-center gap-2.5 rounded-2xl px-5 text-base font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f] disabled:opacity-50 [&_svg]:h-5 [&_svg]:w-5 [&_svg]:shrink-0"
export const LIGHT = cn(BAND, "bg-[#fff8f1] text-[#2a1c12] hover:bg-[#ffe3cf]")
export const QUIET = cn(BAND, "border border-white/25 bg-white/[0.08] px-4 text-[15px] text-[#fff8f2] hover:border-white/50 hover:bg-white/15 aria-pressed:border-[#fff8f1] aria-pressed:bg-[#fff8f1] aria-pressed:text-[#2a1c12]")
export const HERO = "overflow-hidden rounded-3xl bg-[linear-gradient(115deg,#241811_30%,#3b2719)] text-[#fff8f2] shadow-[0_24px_44px_-30px_rgb(40_22_8/0.8)]"
export const PANEL = "rounded-[22px] bg-card shadow-[0_1px_2px_rgb(40_25_10/0.07),0_18px_34px_-26px_rgb(40_25_10/0.5)] dark:border dark:shadow-none"

/** «2 360,00 ₼»: always both digits, the parts kept on one line. */
export function sumText(amount: number, currency: string, locale: string): string {
  const [whole, part] = Math.abs(amount).toFixed(2).split(".")
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, locale === "en" ? "," : "\u00a0")
  return `${amount < 0 ? "−" : ""}${grouped}${locale === "en" ? "." : ","}${part}\u00a0${getCurrencySymbol(currency)}`
}

/** A price may hold four digits after the point: they are not rounded away. */
export function priceText(value: number, currency: string, locale: string): string {
  const cents = value * 100
  return Math.abs(cents - Math.round(cents)) > 1e-6 ? `${numText(value, locale, 4)}\u00a0${getCurrencySymbol(currency)}` : sumText(value, currency, locale)
}

/** The person's own day as a form keeps it. */
export const localDay = (shift = 0): string => { const date = new Date(); date.setDate(date.getDate() + shift); return date.toLocaleDateString("en-CA") }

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
