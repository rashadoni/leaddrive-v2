"use client"

/**
 * «Təsdiqlə», «İmtina», «Sual ver» — the same three buttons in the list and on
 * the request's page. A refusal and a question open one line to write in; the
 * step the person saw goes with the answer, so a request somebody else has just
 * decided is refused instead of passing the next person's step.
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Check, Loader2, MessageCircleQuestion, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Hint } from "@/components/hint"
import { Problem } from "@/components/signatures/shared"
import { announceRequestsChanged } from "@/lib/requests/requests-changed"
import type { RequestView } from "@/lib/requests/view"

const REFUSALS = ["ALREADY_DECIDED", "STEP_MOVED", "OWN_REQUEST", "NOT_YOURS", "NOT_FOUND", "TEXT_REQUIRED"]

export function RequestDecision({ request, onDone }: { request: RequestView; onDone: (next: RequestView | null) => void }) {
  const t = useTranslations("requests")
  const [writing, setWriting] = useState<"reject" | "ask" | null>(null)
  const [text, setText] = useState("")
  const [empty, setEmpty] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!request.may.decide || !request.stepId) return null

  const send = async (what: "approve" | "reject" | "ask") => {
    if (busy) return
    if (what !== "approve" && !text.trim()) return setEmpty(true)
    setBusy(true)
    try {
      const res = await fetch(`/api/v1/requests/${request.id}/${what === "ask" ? "ask" : "decide"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stepId: request.stepId, ...(what === "ask" ? { text } : { decision: what, ...(what === "reject" ? { text } : {}) }) }),
      })
      const body = await res.json().catch(() => null)
      if (res.ok) {
        toast.success(t(what === "approve" ? "doneApproved" : what === "reject" ? "doneRejected" : "doneAsked"))
        setWriting(null)
        setText("")
        onDone(body?.data ?? null)
        announceRequestsChanged()
      } else {
        toast.error(t(REFUSALS.includes(body?.code) ? `refusal_${body.code}` : "failed"))
        if (body?.code === "ALREADY_DECIDED" || body?.code === "STEP_MOVED") onDone(null)
      }
    } catch {
      toast.error(t("failed"))
    }
    setBusy(false)
  }
  const open = (what: "reject" | "ask") => {
    setWriting(writing === what ? null : what)
    setEmpty(false)
  }

  return (
    <div className="relative z-10 w-full space-y-2 md:w-auto" data-testid={`request-decision-${request.id}`}>
      <div className="flex flex-wrap gap-2 md:justify-end">
        <Hint text={t("approveHint")}>
          <Button type="button" size="sm" variant="outline" className="border-green-600/50 text-green-700 dark:text-green-400" disabled={busy} onClick={() => void send("approve")} data-testid={`request-approve-${request.id}`}>
            {busy && !writing ? <Loader2 className="animate-spin" /> : <Check />} {t("approve")}
          </Button>
        </Hint>
        <Hint text={t("rejectHint")}>
          <Button type="button" size="sm" variant={writing === "reject" ? "selected" : "outline"} disabled={busy} onClick={() => open("reject")} data-testid={`request-reject-${request.id}`}><X /> {t("reject")}</Button>
        </Hint>
        <Hint text={t("askHint")}>
          <Button type="button" size="sm" variant={writing === "ask" ? "selected" : "outline"} disabled={busy} onClick={() => open("ask")} data-testid={`request-ask-${request.id}`}><MessageCircleQuestion /> {t("ask")}</Button>
        </Hint>
      </div>
      {writing && (
        <div className="space-y-2 md:w-80">
          <Textarea
            autoFocus rows={2} value={text} maxLength={2000} aria-invalid={empty && !text.trim()}
            aria-label={t(writing === "reject" ? "reasonLabel" : "questionLabel")} placeholder={t(writing === "reject" ? "reasonLabel" : "questionLabel")}
            onChange={(e) => setText(e.target.value)} data-testid={`request-text-${request.id}`}
          />
          {empty && !text.trim() && <Problem text={t(writing === "reject" ? "reasonRequired" : "questionRequired")} />}
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void send(writing)} data-testid={`request-send-${request.id}`}>
            {busy && <Loader2 className="animate-spin" />} {t(writing === "reject" ? "rejectSend" : "askSend")}
          </Button>
        </div>
      )}
    </div>
  )
}
