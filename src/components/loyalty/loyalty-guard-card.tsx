"use client"

/**
 * «Защита карты» in the loyalty builder (owner 2026-12-06, mockup «Защита
 * карты» — «Давай»): the company's one switch, «Код клиента при выдаче
 * награды», and in words what else protects a card. The switch is the
 * administrator's (`/api/v1/loyalty-accounts/till/settings`); everybody else
 * sees how it is set.
 */
import { useCallback, useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2, ShieldCheck } from "lucide-react"
import { MotionCard } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"

interface GuardState {
  rewardCode: boolean
  codeAvailable: boolean
  mayChange: boolean
  awardLimit: number
}

export function LoyaltyGuardCard() {
  const t = useTranslations("slice2.loyaltyGuard")
  const [state, setState] = useState<GuardState | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/loyalty-accounts/till/settings", { cache: "no-store" })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      setState(json.data as GuardState)
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function toggle() {
    if (!state || !state.mayChange || saving) return
    setSaving(true)
    setNote(null)
    try {
      const res = await fetch("/api/v1/loyalty-accounts/till/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rewardCode: !state.rewardCode }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      setState(json.data as GuardState)
      setNote({ ok: true, text: (json.data as GuardState).rewardCode ? t("savedOn") : t("savedOff") })
    } catch {
      setNote({ ok: false, text: t("saveFailed") })
    } finally {
      setSaving(false)
    }
  }

  const on = state?.rewardCode ?? true

  return (
    <MotionCard className="rounded-xl border border-border bg-card p-4" data-testid="loyalty-guard-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 text-primary" /> {t("title")}
          </h2>
          <p className="mt-1 text-sm font-medium">{t("switchLabel")}</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{t("switchHint")}</p>
        </div>
        <button
          data-crm-color-role="toggle"
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={t("switchLabel")}
          aria-disabled={!state || !state.mayChange || saving}
          onClick={() => void toggle()}
          className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition ${
            on ? "bg-primary" : "bg-muted-foreground/30"
          } ${!state || !state.mayChange ? "cursor-not-allowed opacity-50" : ""}`}
        >
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
        </button>
      </div>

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
      {note && (
        <p className={`mt-3 text-xs ${note.ok ? "text-green-700 dark:text-green-300" : "text-red-700 dark:text-red-300"}`} role={note.ok ? "status" : "alert"}>
          {note.text}
        </p>
      )}

      {state && (
        <>
          {!state.mayChange && <p className="mt-3 text-xs text-muted-foreground">{t("adminOnly")}</p>}
          {state.rewardCode && !state.codeAvailable && (
            <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
              {t("codeUnavailable")}
            </p>
          )}
          {!state.rewardCode && (
            <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200" data-testid="loyalty-guard-off">
              {t("offWarning")}
            </p>
          )}
          <ul className="mt-3 list-disc space-y-1 pl-4 text-xs leading-5 text-muted-foreground">
            <li>{t("ruleCode")}</li>
            <li>{t("ruleNoWhatsApp")}</li>
            <li>{t("ruleLimit", { limit: state.awardLimit })}</li>
            <li>{t("ruleByHand")}</li>
          </ul>
        </>
      )}
    </MotionCard>
  )
}
