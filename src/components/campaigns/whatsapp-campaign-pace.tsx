"use client"

import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { AlertTriangle, Play } from "lucide-react"
import { Button } from "@/components/ui/button"
import { campaignRefusalText } from "@/lib/campaigns/send-refusal-text"
import type { PauseReason } from "@/lib/campaigns/whatsapp-pace"
import { formatDateTime } from "@/lib/format-date"

export type CampaignPace = { perDay: number | null; reason: PauseReason | null; nextAt: string | null }

/** Above the delivery figures: why the campaign stands and «Continue», or when the next daily portion goes. */
export function WhatsAppCampaignPace({ campaignId, orgId, status, pace, waiting, onChanged }: {
  campaignId: string; orgId?: string; status: string; pace?: CampaignPace | null; waiting: number; onChanged: () => void
}) {
  const t = useTranslations("campaigns")
  const w = useTranslations("campaigns.whatsappCheck")
  const tc = useTranslations("common")
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState("")

  const resume = async () => {
    if (!confirm(w("resumeConfirm"))) return
    setBusy(true); setProblem("")
    try {
      const res = await fetch(`/api/v1/campaigns/${campaignId}/whatsapp-resume`, { method: "POST", headers: orgId ? { "x-organization-id": orgId } : {} })
      if (!res.ok) setProblem(campaignRefusalText(await res.json().catch(() => null), t, tc("errorGeneric")))
      else onChanged()
    } catch { setProblem(tc("errorGeneric")) } finally { setBusy(false) }
  }

  if (status === "paused") return (
    <div role="status" data-testid="wa-paused" className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30">
      <div className="flex gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden />
        <div className="space-y-1 text-sm">
          <div className="font-semibold">{w("pausedTitle")}</div>
          {pace?.reason && <p>{w(`reason_${pace.reason}`)}</p>}
          <p>{w("pausedWaiting", { count: waiting })}</p>
        </div>
      </div>
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      <Button size="sm" disabled={busy} onClick={resume}><Play className="mr-1 h-3.5 w-3.5" />{w("resume")}</Button>
    </div>
  )
  if (status !== "sending" || !pace?.perDay) return null
  const later = pace.nextAt && new Date(pace.nextAt).getTime() > Date.now()
  return (
    <p data-testid="wa-pace" className="text-sm">
      {w("pace", { perDay: pace.perDay })}{later ? ` ${w("next", { when: formatDateTime(pace.nextAt!, locale) })}` : ""}
    </p>
  )
}
