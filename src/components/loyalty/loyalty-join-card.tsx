"use client"

/**
 * «Клиент получает карту сам» in the loyalty builder (owner 2026-12-06, mockup
 * «Клиент получает карту сам» — «Давай»): the company's one switch, its join
 * link and the QR to put at the till. The switch is the administrator's
 * (`/api/v1/loyalty-accounts/join/settings`); everybody else sees how it is set
 * and may copy the link.
 */
import { useCallback, useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Copy, ExternalLink, Loader2, QrCode } from "lucide-react"
import { SettingCard } from "@/components/loyalty/guided/setting-card"
import { Button } from "@/components/ui/button"
import { JOIN_CODES_PER_ORG_PER_HOUR } from "@/lib/loyalty/self-join-limits"

interface JoinState {
  enabled: boolean
  url: string | null
  qr: string | null
  codeAvailable: boolean
  welcomePoints: number
  joined: number
  mayChange: boolean
}

export function LoyaltyJoinCard() {
  const t = useTranslations("slice2.loyaltyJoin")
  const [state, setState] = useState<JoinState | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [copied, setCopied] = useState<"yes" | "no" | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/loyalty-accounts/join/settings", { cache: "no-store" })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      setState(json.data as JoinState)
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
      const res = await fetch("/api/v1/loyalty-accounts/join/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !state.enabled }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      setState(json.data as JoinState)
      setNote({ ok: true, text: (json.data as JoinState).enabled ? t("savedOn") : t("savedOff") })
    } catch {
      setNote({ ok: false, text: t("saveFailed") })
    } finally {
      setSaving(false)
    }
  }

  async function copy() {
    if (!state?.url) return
    try {
      await navigator.clipboard.writeText(state.url)
      setCopied("yes")
    } catch {
      setCopied("no")
    }
  }

  const on = state?.enabled ?? false

  return (
    <SettingCard icon={QrCode} tint="teal" title={t("title")} text={<><b className="font-medium text-foreground">{t("switchLabel")}.</b> {t("switchHint")}</>} testId="loyalty-join-card" toggle={{ on, label: t("switchLabel"), locked: !state || !state.mayChange || saving, onToggle: () => void toggle(), testId: "loyalty-join-switch" }}>
      {!state && !loadFailed && (
        <div className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        </div>
      )}
      {loadFailed && !state && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-red-700 dark:text-red-300">
          {t("loadFailed")}
          <Button size="sm" variant="outline" onClick={() => void load()}>
            {t("retry")}
          </Button>
        </div>
      )}
      {note && (
        <p className={`mt-3 text-sm ${note.ok ? "text-green-700 dark:text-green-300" : "text-red-700 dark:text-red-300"}`} role={note.ok ? "status" : "alert"}>
          {note.text}
        </p>
      )}

      {state && (
        <>
          {!state.mayChange && <p className="mt-3 text-sm text-muted-foreground">{t("adminOnly")}</p>}
          {!state.enabled && <p className="mt-3 text-sm leading-6 text-muted-foreground">{t("offHint")}</p>}
          {state.enabled && !state.codeAvailable && (
            <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
              {t("codeUnavailable")}
            </p>
          )}

          {state.enabled && state.url && (
            <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start" data-testid="loyalty-join-link">
              {state.qr && (
                // eslint-disable-next-line @next/next/no-img-element -- a data URL made by the server; nothing to optimise
                <img src={state.qr} alt={t("qrAlt")} width={144} height={144} className="h-36 w-36 shrink-0 rounded-lg border border-border bg-white p-1" />
              )}
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-sm font-medium text-muted-foreground">{t("linkLabel")}</p>
                <p className="break-all rounded-md border border-border bg-muted/40 px-2 py-1.5 font-mono text-sm select-all" data-testid="loyalty-join-url">
                  {state.url}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => void copy()}>
                    <Copy className="mr-1.5 h-3.5 w-3.5" /> {copied === "yes" ? t("copied") : t("copy")}
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <a href={state.url} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="mr-1.5 h-3.5 w-3.5" /> {t("open")}
                    </a>
                  </Button>
                </div>
                {copied === "no" && <p className="text-sm text-red-700 dark:text-red-300" role="alert">{t("copyFailed")}</p>}
                <p className="text-sm text-muted-foreground">{t("print")}</p>
              </div>
            </div>
          )}

          <p className="mt-3 text-sm leading-6" data-testid="loyalty-join-welcome">
            {state.welcomePoints > 0 ? t("welcome", { points: state.welcomePoints }) : t("noWelcome")}
          </p>
          {state.joined > 0 && <p className="mt-1 text-sm text-muted-foreground">{t("joined", { count: state.joined })}</p>}
          <ul className="mt-3 list-disc space-y-1 pl-4 text-sm leading-6 text-muted-foreground">
            <li>{t("ruleCode")}</li>
            <li>{t("ruleExisting")}</li>
            <li>{t("ruleCost", { limit: JOIN_CODES_PER_ORG_PER_HOUR })}</li>
          </ul>
        </>
      )}
    </SettingCard>
  )
}
