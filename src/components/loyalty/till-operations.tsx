"use client"

/**
 * What happened at the till (owner 2026-12-07, mockup «Касса делает всё» —
 * «Давай»): purchases — cancelled ones too — and rewards handed over, who, when,
 * on what sum. «Сегодня на кассе» on the till; «Операции кассы» in the program,
 * with the longer periods.
 *
 * The server says who may cancel what (`me`, `admin`, each purchase's
 * `cancelUntil`); this draws «Отменить» only where it would be taken.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { tillMoney } from "@/components/loyalty/till-money"
import { loyaltyNumber } from "@/components/loyalty/loyalty-number"
import { formatDateTime, formatTime } from "@/lib/format-date"

export interface TillOperationRow {
  kind: "purchase" | "reward"
  id: string
  at: string
  contactId: string
  customer: string
  cashier: string
  cashierId: string | null
  amount?: number
  paidAmount?: number
  currency?: string
  promoCode?: string | null
  promoDiscount?: number
  pointsSpent?: number
  pointsEarned?: number
  cancelledAt?: string | null
  cancelledBy?: string | null
  cancelUntil?: string
  rewardName?: string
  confirmation?: string | null
}

interface OperationsState {
  me: string
  admin: boolean
  mayOperate: boolean
  operations: TillOperationRow[]
}

export function TillOperations({
  days: fixedDays,
  refreshKey = 0,
  onCancelled,
  title,
}: {
  /** One period, no choice (the till: today). Without it the reader picks 1, 7 or 30 days. */
  days?: 1 | 7 | 30
  refreshKey?: number
  onCancelled?: (contactId: string, balance: number) => void
  title?: string
}) {
  const t = useTranslations("slice2.loyaltyTill")
  const locale = useLocale()
  const [days, setDays] = useState<1 | 7 | 30>(fixedDays ?? 1)
  const [state, setState] = useState<OperationsState | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const reads = useRef(0)

  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const response = await fetch(`/api/v1/loyalty-accounts/till/operations?days=${days}`, { cache: "no-store" })
      const json = await response.json()
      if (mine !== reads.current) return
      if (!response.ok) throw new Error("load")
      setState({ me: json.me, admin: json.admin, mayOperate: json.mayOperate, operations: json.operations ?? [] })
      setFailed(false)
      setNow(Date.now())
    } catch {
      if (mine === reads.current) setFailed(true)
    }
  }, [days])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  async function cancel(row: TillOperationRow) {
    setBusy(row.id)
    setNote(null)
    try {
      const response = await fetch(`/api/v1/loyalty-accounts/till/purchase/${encodeURIComponent(row.id)}/cancel`, { method: "POST" })
      const json = await response.json().catch(() => ({}))
      if (!response.ok) {
        setNote({ ok: false, text: cancelError(t, json.code) })
      } else {
        setNote({ ok: true, text: t("undone", { balance: loyaltyNumber(Number(json.balance), locale) }) })
        onCancelled?.(row.contactId, json.balance)
      }
      void load()
    } catch {
      setNote({ ok: false, text: t("errGeneric") })
    } finally {
      setBusy(null)
    }
  }

  const time = (iso: string) =>
    days === 1
      ? formatTime(iso, locale, { hour: "2-digit", minute: "2-digit" })
      : formatDateTime(iso, locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })

  function what(row: TillOperationRow): string {
    if (row.kind === "reward") return t("opReward", { name: row.rewardName ?? "", points: loyaltyNumber(row.pointsSpent ?? 0, locale) })
    const money = tillMoney(row.paidAmount ?? 0, row.currency ?? "AZN", locale)
    if (row.cancelledAt) return t("opCancelled", { amount: tillMoney(row.amount ?? 0, row.currency ?? "AZN", locale) })
    const parts = [t("opPurchase", { amount: money })]
    if (row.promoCode) parts.push(t("opPromo", { code: row.promoCode }))
    if (row.pointsSpent) parts.push(t("opSpent", { points: loyaltyNumber(row.pointsSpent, locale) }))
    if (row.pointsEarned) parts.push(t("opEarned", { points: loyaltyNumber(row.pointsEarned, locale) }))
    return parts.join(" · ")
  }

  const mayCancel = (row: TillOperationRow) =>
    !!state &&
    state.mayOperate &&
    row.kind === "purchase" &&
    !row.cancelledAt &&
    !!row.cancelUntil &&
    new Date(row.cancelUntil).getTime() > now &&
    (row.cashierId === state.me || state.admin)

  return (
    <section className="rounded-xl border border-border bg-card p-4 sm:p-5" data-testid="till-operations">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold">{title ?? (fixedDays === 1 ? t("todayTitle") : t("operationsTitle"))}</h2>
        {!fixedDays && (
          <div role="tablist" aria-label={t("operationsTitle")} className="inline-flex gap-0.5 rounded-lg bg-muted p-0.5">
            {([1, 7, 30] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={days === value}
                onClick={() => setDays(value)}
                className={`rounded-md px-3 py-1 text-xs font-medium ${days === value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
              >
                {value === 1 ? t("periodToday") : t("periodDays", { days: value })}
              </button>
            ))}
          </div>
        )}
      </div>

      {note && (
        <p className={`mb-3 text-sm ${note.ok ? "text-green-700 dark:text-green-300" : "text-red-700 dark:text-red-300"}`} role={note.ok ? "status" : "alert"}>
          {note.text}
        </p>
      )}

      {!state && !failed && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("loading")}
        </p>
      )}
      {failed && !state && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {t("operationsLoadFailed")}
          <Button size="sm" variant="outline" onClick={() => void load()}>
            {t("retry")}
          </Button>
        </div>
      )}
      {state && state.operations.length === 0 && <p className="text-sm text-muted-foreground">{days === 1 ? t("todayEmpty") : t("operationsEmpty")}</p>}

      {state && state.operations.length > 0 && (
        <ul className="divide-y divide-border text-sm" data-testid="till-operations-list">
          {state.operations.map((row) => (
            <li
              key={`${row.kind}-${row.id}`}
              className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 py-2.5 sm:grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,11rem)_auto] sm:items-center"
            >
              <span className="text-muted-foreground tabular-nums">{time(row.at)}</span>
              <b className="truncate font-semibold">{row.customer}</b>
              <span className={`col-start-2 sm:col-start-auto ${row.cancelledAt ? "text-muted-foreground line-through decoration-muted-foreground/60" : ""}`}>
                {what(row)}
              </span>
              <span className="col-start-2 text-muted-foreground sm:col-start-auto">
                {row.cancelledAt && row.cancelledBy ? t("opCancelledBy", { name: row.cancelledBy }) : row.cashier}
              </span>
              <span className="col-start-2 sm:col-start-auto sm:justify-self-end">
                {mayCancel(row) && (
                  <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void cancel(row)}>
                    {busy === row.id ? t("cancelling") : t("opCancel")}
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** The words for a refused cancel. */
export function cancelError(t: (key: string, values?: Record<string, string | number>) => string, code: unknown): string {
  switch (code) {
    case "TOO_LATE":
      return t("errCancelTooLate")
    case "NOT_YOURS":
      return t("errCancelNotYours")
    case "POINTS_SPENT":
      return t("errCancelPointsSpent")
    case "CANCELLED":
      return t("errCancelAlready")
    case "NOT_TILL_STAFF":
      return t("errNotStaff")
    default:
      return t("errGeneric")
  }
}
