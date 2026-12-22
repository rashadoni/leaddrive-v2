"use client"

/**
 * The way into the settings of «Клиент без ответа N минут» from «Gələnlər analitikası», beside the
 * first-reply figures: that is where a head of sales reads «14 minutes on average» and wants to be
 * told sooner. Shown only to whoever may read the setting — the server answers 403 to the rest, and
 * then nothing is drawn.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { BellRing } from "lucide-react"
import { Button } from "@/components/ui/button"

export function UnansweredAlertCallout() {
  const t = useTranslations("inboxUnansweredAlert")
  const [alert, setAlert] = useState<{ enabled: boolean; minutes: number } | null>(null)

  useEffect(() => {
    let alive = true
    fetch("/api/v1/settings/inbox-unanswered-alert", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        const settings = json?.data?.settings
        if (alive && settings && typeof settings.minutes === "number") setAlert({ enabled: settings.enabled === true, minutes: settings.minutes })
      })
      .catch(() => undefined)
    return () => { alive = false }
  }, [])

  if (!alert) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3" data-testid="alert-callout">
      <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden>
          <BellRing className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium">{alert.enabled ? t("analyticsOn", { n: alert.minutes }) : t("analyticsOff")}</p>
          {!alert.enabled && <p className="mt-0.5 text-xs text-muted-foreground">{t("analyticsOffHint")}</p>}
        </div>
      </div>
      <Button asChild variant="outline" size="sm">
        <Link href="/inbox/analytics/unanswered-alert">{alert.enabled ? t("analyticsChange") : t("analyticsSet")}</Link>
      </Button>
    </div>
  )
}
