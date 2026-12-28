"use client"

/** The small parts «Pul proqnozu» is made of (docs/mockups/owner-money). The band and the fields are those of «Biz ödəyirik». */
import { useLocale, useTranslations } from "next-intl"
import { dayText, sumText } from "@/lib/finance/forecast/letter-text"
import { isoDay, type ForecastItem, type WeekSpan } from "@/lib/finance/forecast/weeks"
import { cn } from "@/lib/utils"

export const FORECAST_API = "/api/finance/forecast"

export function useForecastWords() {
  const t = useTranslations("cashForecast")
  const locale = useLocale()
  // No year: everything here is within thirteen weeks.
  const day = (value: string) => dayText(value, locale)
  return {
    t, locale, day,
    /** Whole sums lose their zeros: thirteen columns of «,00» are noise. */
    money: (amount: number, currency: string) => sumText(amount, currency, locale),
    week: (span: WeekSpan) => (span.from === span.to ? day(span.from) : t("weekSpan", { from: day(span.from), to: day(span.to) })),
    /** Whose money it is and what for: of an expected one the program's own words. */
    item: (item: ForecastItem) => ({
      who: item.who ?? t(`source.${item.source}`),
      what: [item.who || item.basis === "expected" ? (item.basis === "expected" ? t(`expected.${item.source}`) : item.what) : item.what, item.habit ? t("habit", { days: item.habit }) : null, item.named ? t("named") : null].filter(Boolean).join(", "),
    }),
  }
}
export type ForecastWords = ReturnType<typeof useForecastWords>

/** «28», and the month under the first column and under each month's first week. */
export function weekLabel(spans: readonly WeekSpan[], index: number, locale: string): { day: number; month: string | null } {
  const [year, month, day] = spans[index].from.split("-").map(Number)
  const fresh = index === 0 || spans[index - 1].from.slice(0, 7) !== spans[index].from.slice(0, 7)
  return { day, month: fresh ? dayText(isoDay(new Date(Date.UTC(year, month - 1, 1))), locale).replace(/[\d.,\s]+/g, "").slice(0, 3) : null }
}

export function Switch({ checked, onChange, label, testId }: { checked: boolean; onChange: () => void; label: string; testId: string }) {
  return (
    <button type="button" role="switch" data-crm-color-role="toggle" aria-checked={checked} aria-label={label} data-testid={testId} onClick={onChange} className={cn("h-7 w-12 shrink-0 rounded-full p-[3px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2", checked ? "bg-emerald-700" : "bg-[#bdb5ad] dark:bg-[#5b534c]")}>
      <span className={cn("block h-[22px] w-[22px] rounded-full bg-white transition-transform motion-reduce:transition-none", checked && "translate-x-5")} />
    </button>
  )
}
