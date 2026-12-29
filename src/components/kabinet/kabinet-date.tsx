"use client"

/**
 * A day as a person says it: the day, the month by its name, the year. A calendar opened on this month is a long way to a
 * birthday thirty years ago. Half a date is «not a day», never an empty field.
 */
import { useMemo, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { formatDate } from "@/lib/format-date"

const digits = (value: string, max: number) => value.replace(/\D/g, "").slice(0, max)
export function DatePartsInput({ id, value, invalid, onChange, testId }: { id: string; value: string; invalid: boolean; onChange: (value: string) => void; testId: string }) {
  const t = useTranslations("kabinet.file"), locale = useLocale()
  // What is typed stays as it is typed: «2» on the way to «28» is not turned into «02».
  const [parts, setParts] = useState(() => { const [year = "", month = "", day = ""] = value.split("-"); return { day: day.replace(/^0/, ""), month, year } })
  const months = useMemo(() => Array.from({ length: 12 }, (_, index) => formatDate(`2026-${String(index + 1).padStart(2, "0")}-15T12:00:00Z`, locale, { month: "long", timeZone: "UTC" })), [locale])
  const set = (patch: Partial<typeof parts>) => {
    const next = { ...parts, ...patch }
    setParts(next)
    onChange(next.day || next.month || next.year ? `${next.year}-${next.month}-${next.day.padStart(next.day ? 2 : 0, "0")}` : "")
  }
  const wrong = invalid ? true : undefined
  return <span className="kb-date">
    <input id={id} className="kb-input" inputMode="numeric" autoComplete="off" placeholder={t("day")} aria-invalid={wrong} value={parts.day} onChange={(event) => set({ day: digits(event.target.value, 2) })} data-testid={`${testId}-day`} />
    <select className="kb-input" aria-label={t("month")} aria-invalid={wrong} value={parts.month} onChange={(event) => set({ month: event.target.value })} data-testid={`${testId}-month`}><option value="">{t("month")}</option>{months.map((name, index) => <option key={name} value={String(index + 1).padStart(2, "0")}>{name}</option>)}</select>
    <input className="kb-input" inputMode="numeric" autoComplete="off" placeholder={t("year")} aria-label={t("year")} aria-invalid={wrong} value={parts.year} onChange={(event) => set({ year: digits(event.target.value, 4) })} data-testid={`${testId}-year`} />
  </span>
}
