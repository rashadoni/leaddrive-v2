"use client"

/**
 * «Оплата баллами на кассе» in the loyalty builder (owner 2026-12-07, mockup
 * «Касса делает всё» — «Давай»): one field, «1 балл = 0,01 ₼». Without it the
 * till has no «Оплатить частью баллов» and points go to rewards only. Whoever
 * writes loyalty sets it (`/api/v1/loyalty-accounts/till/settings`); everybody
 * else sees how it is set.
 */
import { useCallback, useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Coins, Loader2 } from "lucide-react"
import { MotionCard } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import { getCurrencySymbol } from "@/lib/currency"
import { tillMoney, tillRate } from "@/components/loyalty/till-money"

interface RateState {
  pointValue: string | null
  currency: string
  mayChangeRate: boolean
}

export function TillRateCard() {
  const t = useTranslations("slice2.loyaltyTillRate")
  const locale = useLocale()
  const [state, setState] = useState<RateState | null>(null)
  const [draft, setDraft] = useState("")
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/loyalty-accounts/till/settings", { cache: "no-store" })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      const data = json.data as RateState
      setState(data)
      setDraft(data.pointValue ? tillRate(data.pointValue, locale) : "")
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
  }, [locale])

  useEffect(() => {
    void load()
  }, [load])

  async function save(value: string | null) {
    if (!state?.mayChangeRate || saving) return
    setSaving(true)
    setNote(null)
    try {
      const res = await fetch("/api/v1/loyalty-accounts/till/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pointValue: value }),
      })
      const json = await res.json().catch(() => null)
      if (res.status === 400) {
        setNote({ ok: false, text: t("bad") })
        return
      }
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      const data = json.data as RateState
      setState(data)
      setDraft(data.pointValue ? tillRate(data.pointValue, locale) : "")
      setNote({ ok: true, text: data.pointValue ? t("saved") : t("savedOff") })
    } catch {
      setNote({ ok: false, text: t("saveFailed") })
    } finally {
      setSaving(false)
    }
  }

  const symbol = getCurrencySymbol(state?.currency ?? "AZN")
  const example = state?.pointValue ? tillMoney(Number(state.pointValue) * 500, state.currency, locale) : null

  return (
    <MotionCard className="rounded-xl border border-border bg-card p-4" data-testid="till-rate-card">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <Coins className="h-4 w-4 text-primary" /> {t("title")}
      </h2>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">{t("hint")}</p>

      {!state && !loadFailed && (
        <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        </div>
      )}
      {loadFailed && !state && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-red-700 dark:text-red-300">
          {t("loadFailed")}
          <Button size="sm" variant="outline" onClick={() => void load()}>
            {t("retry")}
          </Button>
        </div>
      )}

      {state && (
        <form
          className="mt-3 flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void save(draft.trim() === "" ? null : draft.trim())
          }}
        >
          <label htmlFor="till-rate" className="text-sm font-medium">
            {t("label")}
          </label>
          <input
            id="till-rate"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            inputMode="decimal"
            placeholder="0,01"
            disabled={!state.mayChangeRate || saving}
            className="h-9 w-28 rounded-md border border-input bg-background px-3 text-sm tabular-nums disabled:opacity-60"
          />
          <span className="text-sm font-medium">{symbol}</span>
          {state.mayChangeRate && (
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? t("saving") : t("save")}
            </Button>
          )}
          {state.mayChangeRate && state.pointValue && (
            <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => void save(null)}>
              {t("turnOff")}
            </Button>
          )}
        </form>
      )}

      {state && (
        <p className="mt-2 text-xs leading-5 text-muted-foreground" data-testid="till-rate-state">
          {example ? t("example", { money: example }) : t("off")}
        </p>
      )}
      {state && !state.mayChangeRate && <p className="mt-1 text-xs text-muted-foreground">{t("readOnly")}</p>}
      {note && (
        <p className={`mt-2 text-xs ${note.ok ? "text-green-700 dark:text-green-300" : "text-red-700 dark:text-red-300"}`} role={note.ok ? "status" : "alert"}>
          {note.text}
        </p>
      )}
    </MotionCard>
  )
}
