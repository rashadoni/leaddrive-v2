"use client"

/** What the board, the card and the form of budgets share: the scale, the period in words, the requests to the server. */
import { useCallback } from "react"
import { useLocale, useTranslations } from "next-intl"
import { sumText, useCardDays } from "@/components/record-card/look"
import { Tag } from "@/components/erp/work-parts"
import { cn } from "@/lib/utils"
import type { BudgetRow } from "@/lib/procurement/budget/store"
import type { BudgetState } from "@/lib/procurement/budget/rules"

export const BUDGETS_ADDRESS = "/procurement/budgets"
export class BudgetRefusal extends Error { constructor(readonly code: string, readonly details: Record<string, unknown> = {}) { super(code) } }
export async function budgetRequest<T>(path: string, method: "GET" | "POST" | "PATCH" = "GET", body?: unknown): Promise<T> {
  const form = body instanceof FormData
  const res = await fetch(`/api/v1/procurement${path}`, { method, ...(body === undefined ? {} : form ? { body } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) })
  const out = await res.json().catch(() => ({})) as { code?: string; details?: Record<string, unknown>; data?: T }
  if (!res.ok) throw new BudgetRefusal(out.code ?? (res.status === 403 ? "FORBIDDEN" : "OTHER"), out.details)
  return out.data as T
}
/** A refusal in words: `procurement.budgets.refused`. */
export function useBudgetRefusal() {
  const t = useTranslations("procurement.budgets"), period = usePeriod()
  return useCallback((error: unknown): string => {
    const code = error instanceof BudgetRefusal ? error.code : "OTHER", details = error instanceof BudgetRefusal ? error.details : {}
    if (code === "OVERLAP" && typeof details.start === "string") return t("refused.OVERLAP", { period: period(details.start, String(details.end)) })
    return t(t.has(`refused.${code}`) && code !== "OVERLAP" ? `refused.${code}` : "refused.OTHER")
  // `period` is made of the same translations.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t])
}

/** «Yanvar 2027», «I rüb 2027», «2027», else the two days. */
export function usePeriod() {
  const t = useTranslations("procurement.budgets"), { day } = useCardDays()
  return (start: string, end: string): string => {
    const year = start.slice(0, 4), from = Number(start.slice(5, 7)), to = Number(end.slice(5, 7))
    const last = new Date(Date.UTC(Number(end.slice(0, 4)), to, 0)).getUTCDate() === Number(end.slice(8, 10))
    if (start.endsWith("-01") && last && year === end.slice(0, 4)) {
      if (from === to) return t("period.month", { month: t(`months.${from}` as never), year })
      if (to - from === 2 && from % 3 === 1) return t("period.quarter", { n: ["I", "II", "III", "IV"][(from - 1) / 3], year })
      if (from === 1 && to === 12) return t("period.year", { year })
    }
    return `${day(start)} — ${day(end)}`
  }
}

const TONE: Record<BudgetState, "plain" | "good" | "hot" | "bad"> = { ok: "good", low: "hot", over: "bad", closed: "plain", ahead: "plain", past: "hot" }
/** `onBand` — on the dark band, which is dark in both themes. */
export function StateTag({ state, onBand = false }: { state: BudgetState; onBand?: boolean }) {
  const t = useTranslations("procurement.budgets.state")
  if (onBand) return <span data-testid={`budget-state-${state}`} className="inline-flex whitespace-nowrap rounded-full bg-[#ffdcc4] px-2.5 py-0.5 text-[0.8rem] font-semibold text-[#6b2703]">{t(state)}</span>
  return <Tag tone={TONE[state]} testId={`budget-state-${state}`}>{t(state)}</Tag>
}

export type Figures = Pick<BudgetRow, "amount" | "asked" | "promised" | "spent" | "free" | "currency" | "state">
/** Spent, promised, waiting — from the left; what is not coloured is free. Above the budget the whole bar is taken and its end is red. */
export function Scale({ of, thick = false }: { of: Figures; thick?: boolean }) {
  const t = useTranslations("procurement.budgets"), locale = useLocale()
  const used = of.asked + of.promised + of.spent, all = Math.max(of.amount, used) || 1
  const part = (value: number) => ({ width: `${(value / all) * 100}%` })
  return (
    <div className={cn("flex overflow-hidden rounded-full bg-muted", thick ? "h-5" : "h-3.5")} role="img" data-testid="budget-scale"
      aria-label={t("scale", { spent: sumText(of.spent, of.currency, locale), promised: sumText(of.promised, of.currency, locale), asked: sumText(of.asked, of.currency, locale), free: sumText(of.free, of.currency, locale) })}>
      <span className={of.free < 0 ? "bg-[#d9483b]" : "bg-[#2ea160]"} style={part(of.spent)} />
      <span className={of.free < 0 ? "bg-[#ec8a7f]" : "bg-[#f0a35e]"} style={part(of.promised)} />
      <span className="bg-[repeating-linear-gradient(135deg,rgba(234,88,12,.55)_0_5px,rgba(234,88,12,.18)_5px_10px)]" style={part(of.asked)} />
    </div>
  )
}
export const LEGEND = [["spent", "bg-[#2ea160]"], ["promised", "bg-[#f0a35e]"], ["asked", "bg-[repeating-linear-gradient(135deg,rgba(234,88,12,.55)_0_3px,rgba(234,88,12,.18)_3px_6px)]"]] as const
