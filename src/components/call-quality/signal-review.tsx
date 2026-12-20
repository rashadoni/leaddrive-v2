"use client"

/**
 * «Düzdür / Səhvdir» under a signal: the AI proposed, the supervisor decides. A decided signal shows what
 * was decided and «Geri qaytar». The buttons are drawn only for the person the server will accept
 * (`mayReview`); everyone else sees the decision, if there is one.
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Check, Loader2, Undo2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { SignalStatus } from "@/lib/call-quality/types"

export async function sendSignalReview(signalId: string, status: SignalStatus): Promise<boolean> {
  try {
    const res = await fetch(`/api/v1/conversation-insights/signals/${signalId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status }),
    })
    return res.ok
  } catch {
    return false
  }
}

export function SignalReview({ signalId, status, mayReview, onDecided, measured = false }: {
  signalId: string
  status: SignalStatus
  mayReview: boolean
  onDecided: (signalId: string, status: SignalStatus) => void
  /** Counted from the recording, not read by the AI: the question asked of the reviewer is a different one. */
  measured?: boolean
}) {
  const t = useTranslations("slice2.callQuality")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function decide(next: SignalStatus) {
    setBusy(true)
    setFailed(false)
    const saved = await sendSignalReview(signalId, next)
    setBusy(false)
    if (saved) onDecided(signalId, next)
    else setFailed(true)
  }

  if (!mayReview && status === "open") return null
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={`signal-review-${signalId}`}>
      {status === "open" ? (
        <>
          <span className="text-xs text-muted-foreground">{measured ? t("reviewAskMeasured") : t("reviewAsk")}</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void decide("confirmed")}>
            {busy ? <Loader2 className="animate-spin" /> : <Check />} {t("confirm")}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void decide("dismissed")}>
            <X /> {t("dismiss")}
          </Button>
        </>
      ) : (
        <>
          <span className="text-xs text-muted-foreground">{status === "confirmed" ? t("confirmed") : t("dismissed")}</span>
          {mayReview && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void decide("open")}>
              <Undo2 /> {t("undo")}
            </Button>
          )}
        </>
      )}
      {failed && <span className="text-xs text-red-700 dark:text-red-300">{t("reviewFailed")}</span>}
    </div>
  )
}
