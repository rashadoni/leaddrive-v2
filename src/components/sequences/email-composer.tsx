"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

/** What the composer needs of a touch — a queue row or the touch on a person's card. */
export interface ComposerTouch {
  enrollmentId: string
  entityName: string
  entityCompany: string | null
  entityEmail: string | null
  stepSubject: string | null
  stepBody: string | null
}

// ─── Email composer (email step actually sends via the org's SMTP/Resend) ────

/** Fill {{contact_name}} / {{company_name}} etc. from the touch, client-side. */
export function fillVars(text: string, touch: ComposerTouch): string {
  const first = touch.entityName.split(/\s+/)[0] ?? touch.entityName
  const map: Record<string, string> = {
    contact_name: touch.entityName,
    recipient_name: touch.entityName,
    first_name: first,
    company_name: touch.entityCompany ?? "",
    company: touch.entityCompany ?? "",
    email: touch.entityEmail ?? "",
  }
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (k in map ? map[k] : m))
}

/** The letter of a touch: its fields, sending it, and what to do when the company's mail does not work. */
export function useTouchLetter({ touch, onSent, onMarkSent }: { touch: ComposerTouch; onSent: () => void; onMarkSent: () => void }) {
  const t = useTranslations("sequencesPage")
  const [subject, setSubject] = useState(fillVars(touch.stepSubject ?? "", touch))
  const [body, setBody] = useState(fillVars(touch.stepBody ?? "", touch))
  const [sending, setSending] = useState(false)
  const [error, setError] = useState("")
  const [smtpDown, setSmtpDown] = useState(false)

  const send = async () => {
    if (!touch.entityEmail) { setError(t("composer.noEmail")); return }
    setSending(true)
    setError("")
    try {
      const res = await fetch(`/api/v1/sequences/enrollments/${touch.enrollmentId}/send-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The textarea is plain text; send as simple HTML (newlines → <br>).
        body: JSON.stringify({ subject, body: body.replace(/\n/g, "<br>") }),
      })
      if (res.ok) { onSent(); return }
      const b = await res.json().catch(() => ({}))
      if (res.status === 502) setSmtpDown(true) // mail not configured / failed — offer manual fallback
      if (res.status === 429 && b.limitReached) { setError(t("dailyLimit.reachedBanner")); return }
      setError(b.error ?? t("composer.sendFailed"))
    } catch {
      setError(t("composer.sendFailed"))
    } finally {
      setSending(false)
    }
  }

  const fields = (rows: number) => (
    <div className="space-y-3">
      <div className="text-xs text-muted-foreground">
        {t("composer.to")}: <span className="font-medium text-foreground">{touch.entityEmail ?? "—"}</span>
      </div>
      {!touch.entityEmail && <p className="text-sm text-destructive">{t("composer.noEmail")}</p>}
      <div className="grid gap-1.5">
        <label className="text-xs font-medium" htmlFor={`letter-subject-${touch.enrollmentId}`}>{t("composer.subject")}</label>
        <Input id={`letter-subject-${touch.enrollmentId}`} value={subject} onChange={(e) => setSubject(e.target.value)} />
      </div>
      <div className="grid gap-1.5">
        <label className="text-xs font-medium" htmlFor={`letter-body-${touch.enrollmentId}`}>{t("composer.body")}</label>
        <textarea
          id={`letter-body-${touch.enrollmentId}`}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={rows}
          className="w-full text-sm border border-input rounded-md px-3 py-2 bg-background resize-y"
        />
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {smtpDown && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          {t("composer.smtpDown")}
          <div className="mt-2 flex gap-2">
            <a
              href={`mailto:${touch.entityEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}
              className="underline font-medium"
            >
              {t("composer.openMailClient")}
            </a>
            <button type="button" onClick={onMarkSent} className="underline font-medium">{t("composer.markSent")}</button>
          </div>
        </div>
      )}
    </div>
  )
  return { fields, send, sending }
}

export function EmailComposer({ touch, onClose, onSent, onMarkSent }: {
  touch: ComposerTouch
  onClose: () => void
  onSent: () => void
  onMarkSent: () => void
}) {
  const t = useTranslations("sequencesPage")
  const letter = useTouchLetter({ touch, onSent, onMarkSent })

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-card border border-border rounded-xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b flex items-center justify-between">
          <h2 className="font-semibold">{t("composer.title", { name: touch.entityName })}</h2>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground text-xl leading-none">×</button>
        </div>
        <div className="p-5 flex-1 overflow-y-auto">{letter.fields(9)}</div>
        <div className="px-5 py-4 border-t flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={letter.sending}>{t("form.cancel")}</Button>
          <Button onClick={letter.send} disabled={letter.sending || !touch.entityEmail}>
            {letter.sending ? t("composer.sending") : t("composer.send")}
          </Button>
        </div>
      </div>
    </div>
  )
}
