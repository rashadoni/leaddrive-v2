"use client"

import { useLocale, useTranslations } from "next-intl"
import type { HomeFigure } from "@/lib/reports/home/figures"
import { changeOf, verdictOf } from "@/lib/reports/home/story"
import { getCurrencySymbol } from "@/lib/constants"

/** Digits and signs only: Chromium has no Azerbaijani month names or number format. */
export const dayText = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`

/** How the page says a figure, in one place: «48 200 ₼», «12 dəq», «+12%». */
export function useHomeWords(currency: string) {
  const t = useTranslations("analyticsHome")
  const locale = useLocale()
  const number = (value: number) => {
    const [whole, part] = String(Math.round(Math.abs(value) * 10) / 10).split(".")
    const grouped = whole.replace(/\B(?=(\d{3})+$)/g, locale === "en" ? "," : "\u00a0")
    return `${value < 0 ? "−" : ""}${grouped}${part ? `${locale === "en" ? "." : ","}${part}` : ""}`
  }
  const money = (value: number) => `${number(Math.round(value))}\u00a0${getCurrencySymbol(currency)}`
  const amount = (kind: HomeFigure["kind"], value: number | null) =>
    value === null ? t("nothing") : kind === "money" ? money(value) : kind === "minutes" ? waiting(value) : kind === "hours" ? t("hours", { value: number(value) }) : number(value)
  const waiting = (minutes: number) => (minutes >= 120 ? t("hours", { value: number(minutes / 60) }) : t("minutes", { value: number(minutes) }))
  /** A source or a channel is kept as a code; one the page has no word for is shown as it is. */
  const code = (value: string) => (t.has(`code.${value.toLowerCase()}`) ? t(`code.${value.toLowerCase()}`) : value)
  const label = (figure: Pick<HomeFigure, "key">) => t(`figure.${figure.key}`)
  const change = (figure: HomeFigure) => {
    const percent = changeOf(figure)
    return percent === null ? null : `${percent > 0 ? "+" : percent < 0 ? "−" : ""}${Math.abs(percent)}%`
  }
  const tone = (figure: HomeFigure) => ({ [1]: "text-emerald-700 dark:text-emerald-400", [0]: "text-muted-foreground", [-1]: "text-destructive" })[verdictOf(figure)]
  const why = (figure: HomeFigure) => {
    if (figure.why?.kind === "held") return t("held", { percent: figure.why.percent, names: figure.why.names.map(code).join(", ") })
    if (figure.why) return t("moved", { name: code(figure.why.name), by: `${figure.why.by > 0 ? "+" : ""}${amount(figure.kind, figure.why.by)}` })
    return figure.before === null ? null : t("wasNow", { before: amount(figure.kind, figure.before), now: amount(figure.kind, figure.now) })
  }
  return { t, money, number, amount, code, label, change, tone, why }
}
