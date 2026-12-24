"use client"

import { useLocale, useTranslations } from "next-intl"
import type { Month } from "@/lib/erp/accounting-settings"
import { formatDate } from "@/lib/format-date"

/** «İyun», not «Iyun». */
const capital = (text: string, locale: string) => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)
const MONTHS = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, "0"))
const SELECT = "h-9 rounded-lg border border-input bg-card px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"

/** «Yanvar 2026», in the reader's language. */
export function useMonthName(): (month: Month) => string {
  const locale = useLocale()
  return (month) => capital(formatDate(`${month}-01T00:00:00Z`, locale, { month: "long", year: "numeric", timeZone: "UTC" }), locale)
}

/** The same month inside a sentence: «с января 2026», «yanvar 2026 ayından». The day's form is the one Russian needs there. */
export function useMonthInside(): (month: Month) => string {
  const locale = useLocale()
  return (month) => {
    const named = formatDate(`${month}-01T00:00:00Z`, locale, { month: "long", ...(locale === "ru" ? { day: "numeric" as const } : {}), timeZone: "UTC" }).replace(/\d+/g, "").trim()
    return `${locale === "az" ? named.toLocaleLowerCase("az") : named} ${month.slice(0, 4)}`
  }
}

/** A month and a year: the browser's own month field speaks its language and is missing in some browsers. */
export function MonthField({ value, onChange, label, testId, disabled }: { value: Month; onChange: (month: Month) => void; label: string; testId: string; disabled?: boolean }) {
  const t = useTranslations("erpSettings")
  const locale = useLocale()
  const [year, month] = value.split("-")
  const now = new Date().getUTCFullYear()
  const from = Math.min(Number(year), now - 5)
  const to = Math.max(Number(year), now + 2)
  return (
    <span role="group" aria-label={label} className="inline-flex gap-2" data-testid={testId}>
      <select aria-label={t("month")} value={month} disabled={disabled} onChange={(event) => onChange(`${year}-${event.target.value}`)} className={SELECT}>
        {MONTHS.map((number) => <option key={number} value={number}>{capital(formatDate(`2026-${number}-01T00:00:00Z`, locale, { month: "long", timeZone: "UTC" }), locale)}</option>)}
      </select>
      <select aria-label={t("year")} value={year} disabled={disabled} onChange={(event) => onChange(`${event.target.value}-${month}`)} className={SELECT}>
        {Array.from({ length: to - from + 1 }, (_, index) => String(from + index)).map((number) => <option key={number}>{number}</option>)}
      </select>
    </span>
  )
}
