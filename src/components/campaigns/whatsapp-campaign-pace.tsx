"use client"

import { useLocale, useTranslations } from "next-intl"
import type { PauseReason } from "@/lib/campaigns/whatsapp-pace"
import { formatDateTime } from "@/lib/format-date"

export type CampaignPace = { perDay: number | null; reason: PauseReason | null; nextAt: string | null }

/** Above the delivery figures: how many go a day and when the next portion does. Why a campaign stands is said in its band. */
export function WhatsAppCampaignPace({ status, pace }: { status: string; pace?: CampaignPace | null }) {
  const w = useTranslations("campaigns.whatsappCheck")
  const locale = useLocale()
  if (status !== "sending" || !pace?.perDay) return null
  const later = pace.nextAt && new Date(pace.nextAt).getTime() > Date.now()
  return (
    <p data-testid="wa-pace">
      {w("pace", { perDay: pace.perDay })}{later ? ` ${w("next", { when: formatDateTime(pace.nextAt!, locale) })}` : ""}
    </p>
  )
}
