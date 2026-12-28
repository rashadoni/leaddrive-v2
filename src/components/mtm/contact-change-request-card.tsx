"use client"

import Link from "next/link"
import { useState } from "react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { ArrowDown, Check, ExternalLink, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import type { AgentRequestRow } from "@/lib/mtm/agent-requests"

const FIELD_KEYS = ["firstName", "lastName", "middleName", "phone", "mobilePhone", "workPhone", "email", "specialtyName", "category", "notes", "addressStreet", "addressDistrict", "addressLocality"] as const

/**
 * A doctor's workplace or data request, decided in «Sorğular» (owner
 * 2026-12-28). Until this the web could not decide a workplace change at all:
 * it showed on the doctor's card with no buttons. The decision is the same
 * route the managers' app uses (`contact-change-requests/[id]/decision`).
 */
export function ContactChangeRequestCard({ row, onDecided }: { row: AgentRequestRow; onDecided: () => void }) {
  const t = useTranslations("mtmRequests")
  const [comment, setComment] = useState("")
  const [busy, setBusy] = useState(false)
  const [rejecting, setRejecting] = useState(false)

  const decide = async (decision: "APPROVED" | "REJECTED") => {
    const text = comment.trim() || (decision === "APPROVED" ? t("approvedComment") : "")
    if (!text) {
      setRejecting(true)
      return
    }
    setBusy(true)
    try {
      const response = await fetch(`/api/v1/mtm/contact-change-requests/${row.id}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, comment: text }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.success === false) {
        const code = typeof body?.code === "string" ? body.code : ""
        throw new Error(t.has(`refusals.${code}`) ? t(`refusals.${code}`) : t("failed"))
      }
      toast.success(decision === "APPROVED" ? t("approvedToast") : t("rejectedToast"))
      onDecided()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("failed"))
    } finally {
      setBusy(false)
    }
  }

  const fields = row.fields.filter((key) => (FIELD_KEYS as readonly string[]).includes(key))
  const otherFields = row.fields.length - fields.length

  return (
    <div className="space-y-3" data-testid="mtm-contact-change-request">
      {row.subkind === "WORKPLACE_UPSERT" || row.subkind === "WORKPLACE_END" ? (
        <div className="grid gap-1 rounded-xl bg-muted/50 p-3 text-sm">
          {row.from ? <span className="text-muted-foreground line-through">{row.from}</span> : null}
          {row.from && row.to ? <ArrowDown className="h-4 w-4 text-primary" aria-hidden="true" /> : null}
          {row.to ? <b className="font-semibold">{row.to}</b> : null}
          {row.subkind === "WORKPLACE_END" ? <b className="font-semibold">{t("workplaceEnd")}</b> : null}
        </div>
      ) : null}
      {row.subkind === "CONTACT_UPDATE" && row.fields.length ? (
        <div className="rounded-xl bg-muted/50 p-3 text-sm">
          <div className="text-muted-foreground">{t("fieldsChange")}</div>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {fields.map((key) => <span key={key} className="rounded-full bg-card px-2.5 py-0.5 text-xs font-semibold">{t(`fields.${key}`)}</span>)}
            {otherFields > 0 ? <span className="rounded-full bg-card px-2.5 py-0.5 text-xs font-semibold">+{otherFields}</span> : null}
          </div>
        </div>
      ) : null}
      {row.note ? <p className="rounded-xl border border-border p-3 text-sm"><span className="text-muted-foreground">{t("agentNote")}: </span>{row.note}</p> : null}
      {row.contactId ? (
        <Link href={`/mtm/contacts/${row.contactId}`} className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">
          <ExternalLink className="h-4 w-4" aria-hidden="true" />{t("openDoctor")}
        </Link>
      ) : null}
      <Textarea rows={2} value={comment} onChange={(event) => setComment(event.target.value)} placeholder={rejecting ? t("rejectReasonNeeded") : t("commentPlaceholder")} aria-invalid={rejecting && !comment.trim()} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => void decide("REJECTED")}><X className="mr-1 h-4 w-4" />{t("reject")}</Button>
        <Button type="button" disabled={busy} onClick={() => void decide("APPROVED")}><Check className="mr-1 h-4 w-4" />{t("approve")}</Button>
      </div>
    </div>
  )
}
