"use client"

import { useEffect, useState } from "react"
import { campaignRefusalText } from "@/lib/campaigns/send-refusal-text"

export interface Reach {
  /** Who would get it if it went now; null — not counted. */
  count: number | null
  /** Why the rest would not. */
  left: { label: string; count: number }[]
  /** The server refuses this audience: said in the person's words. */
  problem: string | null
  /** There is no one to send to — not «the channel is not connected» or «the template is not approved». */
  nobody: boolean
}

const NOT_PEOPLE = new Set(["provider_missing", "template_not_approved", "outside_window_no_template"])
const REASONS: Record<string, string> = {
  missing_phone: "missingPhone", opted_out: "optedOut", outside_window_no_template: "outsideWindow", provider_missing: "providerMissing",
  template_not_approved: "templateNotApproved", missing_chat_id: "missingChat", missing_telegram_handle: "missingHandle", batch_cap: "batchCap",
}
type Words = (key: string, values?: Record<string, string | number>) => string

/** Asks the send's own audience check, so the card names the number that will really go. SMS has no such check. */
export function useReach(campaign: { id: string; type: string; recipientMode?: string | null; recipientIds?: string[]; recipientSource?: string | null; segmentId?: string | null; flowData?: unknown; totalRecipients?: number | null } | null, asked: boolean, orgId: string | undefined, t: Words): Reach {
  const [answer, setAnswer] = useState<{ key: string; status: number; body: Record<string, unknown> } | null>(null)
  const counted = asked && campaign !== null && campaign.type !== "sms"
  const body = counted ? JSON.stringify({
    type: campaign.type, recipientMode: campaign.recipientMode || (campaign.segmentId ? "segment" : "all"), recipientIds: campaign.recipientIds ?? [],
    recipientSource: campaign.recipientSource || undefined, segmentId: campaign.segmentId || undefined, flowData: campaign.flowData ?? undefined,
  }) : null
  useEffect(() => {
    if (!body) return
    const controller = new AbortController()
    fetch("/api/v1/campaigns/eligibility", { method: "POST", headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": orgId } : {}) }, body, signal: controller.signal })
      .then(async (response) => setAnswer({ key: body, status: response.status, body: await response.json() }))
      .catch(() => {})
    return () => controller.abort()
  }, [body, orgId])

  if (!counted) return { count: asked && campaign?.totalRecipients ? campaign.totalRecipients : null, left: [], problem: null, nobody: false }
  if (!answer || answer.key !== body) return { count: null, left: [], problem: null, nobody: false }
  if (answer.status === 422) return { count: null, left: [], problem: campaignRefusalText(answer.body, t, t("card.reachFailed")), nobody: true }
  const data = answer.body.data as { eligible?: number; noAddress?: number; refused?: number; unsubscribed?: number; duplicates?: number; reasons?: { code: string; count: number }[] } | undefined
  if (typeof data?.eligible !== "number") return { count: null, left: [], problem: null, nobody: false }
  const left = data.reasons
    ? data.reasons.map((reason) => ({ label: REASONS[reason.code] ? t(`card.left.${REASONS[reason.code]}`) : reason.code, count: reason.count }))
    : (["noAddress", "refused", "unsubscribed", "duplicates"] as const).map((key) => ({ label: t(`card.left.${key}`), count: data[key] ?? 0 }))
  return { count: data.eligible, left: left.filter((row) => row.count > 0), problem: null, nobody: data.eligible === 0 && !data.reasons?.some((reason) => NOT_PEOPLE.has(reason.code)) }
}
