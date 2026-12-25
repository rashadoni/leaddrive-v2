"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import type { CurrencyFigures } from "@/lib/reports/sales-figures"
import { fmtAmount } from "@/lib/utils"

/** A row whose currency was never written is in the organization's own. */
export const moneyText = (amount: number, currency: string) => fmtAmount(amount, currency || undefined)

/** One line per currency: they are never added together. */
export function moneyLines(rows: ReadonlyArray<{ currency: string; amount: number }>) {
  const shown = rows.length > 0 ? rows : [{ currency: "", amount: 0 }]
  return shown.map((row) => <span key={row.currency} className="block">{moneyText(row.amount, row.currency)}</span>)
}

/** «12.26»: digits — Chromium has no Azerbaijani month names. */
const monthText = (month: string) => `${month.slice(5)}.${month.slice(2, 4)}`

/**
 * Won deals by the month they were won, and what the open ones are expected to bring (lib/reports/sales-figures).
 * One currency on screen at a time.
 */
export function SalesForecastChart({ figures, currentMonth }: { figures: readonly CurrencyFigures[]; currentMonth: string }) {
  const t = useTranslations("reports")
  const [picked, setPicked] = useState<string | null>(null)
  const shown = figures.find((row) => row.currency === picked) ?? figures[0]
  if (!shown) return null
  const highest = Math.max(...shown.months.map((row) => row.won + row.expected), 0)
  const expected = shown.months.reduce((sum, row) => sum + row.expected, 0)

  return (
    <div>
      {figures.length > 1 && (
        <div className="mb-3 flex gap-1.5">
          {figures.map((row) => (
            <button
              key={row.currency}
              type="button"
              aria-pressed={row.currency === shown.currency}
              onClick={() => setPicked(row.currency)}
              className={`rounded-md border px-2 py-1 text-xs font-medium ${row.currency === shown.currency ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-muted"}`}
            >
              {row.currency}
            </button>
          ))}
        </div>
      )}

      {highest === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t("forecastEmpty")}</p>
      ) : (
        <>
          <div className="flex h-24 items-end gap-1" role="img" aria-label={t("salesForecast")}>
            {shown.months.map((row) => (
              <div
                key={row.month}
                data-month={row.month}
                title={[`${monthText(row.month)}`, row.won > 0 ? `${t("legendActual")}: ${moneyText(row.won, shown.currency)}` : "", row.expected > 0 ? `${t("legendForecast")}: ${moneyText(row.expected, shown.currency)}` : ""].filter(Boolean).join("\n")}
                className="flex h-full flex-1 flex-col justify-end"
              >
                <div className="w-full rounded-t border-t-2 border-dashed border-primary bg-primary/40" style={{ height: `${(row.expected / highest) * 100}%`, display: row.expected > 0 ? undefined : "none" }} />
                <div className="w-full bg-primary" style={{ height: `${(row.won / highest) * 100}%`, display: row.won > 0 ? undefined : "none" }} />
              </div>
            ))}
          </div>
          <div className="mt-1 flex gap-1">
            {shown.months.map((row) => (
              <div key={row.month} className={`flex-1 text-center text-[9px] ${row.month === currentMonth ? "font-bold text-foreground" : "text-muted-foreground"}`}>{monthText(row.month)}</div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
            <span className="flex items-center gap-1"><span className="h-2 w-3 rounded bg-primary" /> {t("legendActual")}</span>
            <span className="flex items-center gap-1"><span className="h-2 w-3 rounded border-t border-dashed border-primary bg-primary/40" /> {t("legendForecast")}</span>
            <span className="ml-auto font-medium">{t("forecastExpected", { amount: moneyText(expected, shown.currency) })}</span>
          </div>
        </>
      )}
      {shown.undatedWon > 0 && <p className="mt-2 text-[11px] text-muted-foreground">{t("forecastUndated", { count: shown.undatedWon })}</p>}
      {shown.unplacedOpen > 0 && <p className="mt-1 text-[11px] text-muted-foreground">{t("forecastUnplaced", { count: shown.unplacedOpen })}</p>}
    </div>
  )
}
