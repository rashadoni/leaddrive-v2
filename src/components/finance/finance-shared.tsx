"use client"

import { useTranslations } from "next-intl"
import { getCurrencySymbol } from "@/lib/currency"

/** Whole sums without qəpik, the rest with both digits: a debt of 0.40 used to read «0 ₼», a 2.50 bank fee «−3». */
export function fmt(n: number): string {
  const whole = Math.round(n * 100) % 100 === 0
  return n.toLocaleString(undefined, whole ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** «1 500 ₼» — the sign of the figure's own currency, never the organization's over somebody else's money. */
export function money(amount: number, currency: string): string {
  return `${fmt(amount)} ${getCurrencySymbol(currency)}`
}

// The API's English names of the buckets → the words of `finance.dash`.
const AGING_LABEL_KEYS: Record<string, string> = {
  "Current": "aging.current",
  "1-30 days": "aging.d1_30",
  "31-60 days": "aging.d31_60",
  "61-90 days": "aging.d61_90",
  "90+": "aging.d90plus",
}

export function useAgingLabel(): (label: string) => string {
  const t = useTranslations("finance.dash")
  return (label) => (AGING_LABEL_KEYS[label] ? t(AGING_LABEL_KEYS[label]) : label)
}

/**
 * Which currency the figures are in. Drawn only where there is a choice: money of two currencies is two sets of
 * figures, because there are no exchange rates to make one of them.
 */
export function CurrencySwitch({ currencies, value, onChange }: { currencies: readonly string[]; value: string; onChange: (currency: string) => void }) {
  const t = useTranslations("finance.dash")
  if (currencies.length < 2) return null
  return (
    <div className="flex items-center gap-2" data-testid="currency-switch">
      <span className="text-xs text-muted-foreground">{t("currencyLabel")}</span>
      <div className="inline-flex gap-1" role="group" aria-label={t("currencyLabel")}>
        {currencies.map((code) => (
          <button
            key={code}
            type="button"
            data-crm-filter
            data-state={code === value ? "active" : "inactive"}
            aria-pressed={code === value}
            onClick={() => onChange(code)}
            className="h-9 px-3 text-sm"
          >
            {code}
          </button>
        ))}
      </div>
    </div>
  )
}
