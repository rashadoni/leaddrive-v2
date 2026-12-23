"use client"

/**
 * «Отправить приглашения» of a survey: whom, by what, how many it will reach — said before the button is
 * pressed — and what happened after. Who is asked and who is left alone is decided by the server
 * (src/lib/surveys/send-survey.ts); the window words it.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { AlertTriangle, CheckCircle2, Loader2, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"

type Channel = "email" | "sms"
type Who = "segment" | "all" | "typed"
type Preview = { willAsk: number; asked: number; answered: number; refused: number; mailReady: boolean; from: { name: string; email: string } | null }
type Totals = { sent: number; failed: number; refused: number; asked: number; answered: number }

const REFUSALS: Record<string, string> = {
  MAIL_NOT_CONNECTED: "refusedMail",
  SEGMENT_MISSING: "refusedSegment",
  SURVEY_NOT_ACTIVE: "refusedNotActive",
  EMAIL_INVALID: "refusedEmails",
  PHONE_INVALID: "refusedPhones",
  NOBODY: "refusedNobody",
}

const splitList = (text: string) => [...new Set(text.split(/[\n,;]+/).map((one) => one.trim()).filter(Boolean))]

export function SurveySendDialog({ surveyId, surveyName, open, onOpenChange, canConnectMail, onSent }: {
  surveyId: string
  surveyName: string
  open: boolean
  onOpenChange: (open: boolean) => void
  canConnectMail: boolean
  onSent: () => void
}) {
  const t = useTranslations("surveys.send")
  const tc = useTranslations("common")
  const [channel, setChannel] = useState<Channel>("email")
  const [who, setWho] = useState<Who>("segment")
  const [segments, setSegments] = useState<Array<{ id: string; name: string }>>([])
  const [segmentId, setSegmentId] = useState("")
  const [typed, setTyped] = useState("")
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState("")
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [totals, setTotals] = useState<Totals | null>(null)
  const reads = useRef(0)

  useEffect(() => {
    let live = true
    fetch("/api/v1/segments?limit=200")
      .then(async (res) => (res.ok ? res.json() : null))
      .then((json) => { if (live) setSegments((json?.data?.segments ?? []).map((one: { id: string; name: string }) => ({ id: one.id, name: one.name }))) })
      .catch(() => {})
    return () => { live = false }
  }, [])

  const ready = who === "all" || (who === "segment" ? Boolean(segmentId) : splitList(typed).length > 0)
  const body = useCallback(() => ({
    channel,
    ...(who === "all" ? { allActiveContacts: true } : who === "segment" ? { segmentId } : channel === "email" ? { emails: splitList(typed) } : { phones: splitList(typed) }),
  }), [channel, who, segmentId, typed])

  const ask = useCallback(async (extra: object) => {
    const res = await fetch(`/api/v1/surveys/${surveyId}/send`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body(), ...extra }) })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.success) throw new Error(REFUSALS[json?.code] ?? "refusedUnknown")
    return json.data
  }, [surveyId, body])

  // The numbers follow the choice; an answer to an older choice is not shown.
  useEffect(() => {
    const mine = ++reads.current
    setPreview(null)
    setError("")
    if (!ready) return
    const timer = setTimeout(() => {
      ask({ preview: true })
        .then((data: Preview) => { if (reads.current === mine) setPreview(data) })
        .catch((failure: Error) => { if (reads.current === mine) setError(t(Object.values(REFUSALS).includes(failure.message) ? failure.message : "refusedUnknown")) })
    }, who === "typed" ? 500 : 0)
    return () => clearTimeout(timer)
  }, [ask, ready, who, t])

  const send = async () => {
    if (!preview) return
    const batchId = crypto.randomUUID()
    const sum: Totals = { sent: 0, failed: 0, refused: 0, asked: 0, answered: 0 }
    setError("")
    setProgress({ done: 0, total: preview.willAsk })
    try {
      for (;;) {
        const part = await ask({ batchId })
        sum.sent += part.sent
        sum.failed += part.failed
        sum.refused += part.refused
        const { skipped } = part
        setTotals({ ...sum, refused: sum.refused + skipped.refused, asked: skipped.asked, answered: skipped.answered })
        setProgress({ done: sum.sent + sum.failed + sum.refused, total: preview.willAsk })
        if (part.remaining === 0 || part.sent + part.failed + part.refused === 0) break
      }
    } catch (failure) {
      const key = failure instanceof Error ? failure.message : ""
      setError(t(Object.values(REFUSALS).includes(key) ? key : "refusedUnknown"))
    } finally {
      setProgress(null)
      onSent()
    }
  }

  const skipped = (counts: { asked: number; answered: number; refused: number }) =>
    [
      counts.asked > 0 ? t("skippedAsked", { count: counts.asked }) : "",
      counts.answered > 0 ? t("skippedAnswered", { count: counts.answered }) : "",
      counts.refused > 0 ? t("skippedRefused", { count: counts.refused }) : "",
    ].filter(Boolean)
  const sending = progress !== null

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!sending) onOpenChange(next) }}>
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription>{surveyName}</DialogDescription>
      </DialogHeader>
      <DialogContent>
        {totals && !sending ? (
          <div className="space-y-2 text-sm" role="status">
            <p className="flex items-start gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />{t("resultSent", { count: totals.sent })}</p>
            {totals.failed > 0 && <p className="text-red-700 dark:text-red-300">{t("resultFailed", { count: totals.failed })}</p>}
            {skipped(totals).map((line) => <p key={line} className="text-muted-foreground">{line}</p>)}
            {error && <p className="text-red-700 dark:text-red-300" role="alert">{error}</p>}
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <Label>{t("channelLabel")}</Label>
              <div role="group" aria-label={t("channelLabel")} className="mt-1 flex w-fit gap-1 rounded-lg bg-muted p-1">
                {(["email", "sms"] as const).map((one) => (
                  <button key={one} type="button" aria-pressed={channel === one} disabled={sending} onClick={() => { setChannel(one); setTyped("") }}
                    className={`rounded-md px-3 py-1 text-sm ${channel === one ? "bg-background shadow-sm" : "text-muted-foreground"}`}>
                    {t(one)}
                  </button>
                ))}
              </div>
            </div>
            <fieldset disabled={sending} className="space-y-2">
              <legend className="text-sm font-medium">{t("whoLabel")}</legend>
              {(["segment", "all", "typed"] as const).map((one) => (
                <label key={one} className="flex items-center gap-2 text-sm">
                  <input type="radio" name="survey-who" value={one} checked={who === one} onChange={() => setWho(one)} />
                  {t(one === "typed" ? (channel === "email" ? "whoEmails" : "whoPhones") : one === "all" ? "whoAll" : "whoSegment")}
                </label>
              ))}
            </fieldset>
            {who === "segment" && (segments.length > 0 ? (
              <Select value={segmentId} onChange={(e) => setSegmentId(e.target.value)} aria-label={t("whoSegment")} disabled={sending}>
                <option value="">{t("chooseSegment")}</option>
                {segments.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
              </Select>
            ) : (
              <p className="text-sm text-muted-foreground">{t("noSegments")} <Link href="/segments" className="underline">{t("openSegments")}</Link></p>
            ))}
            {who === "typed" && (
              <Textarea value={typed} onChange={(e) => setTyped(e.target.value)} rows={4} disabled={sending} aria-label={t(channel === "email" ? "whoEmails" : "whoPhones")}
                placeholder={channel === "email" ? "aynur@example.az, orxan@example.az" : "+994501234567"} />
            )}

            {ready && !preview && !error && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("counting")}</p>}
            {preview && !preview.mailReady && (
              <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/30 dark:text-red-100" role="alert">
                <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" />{t("mailTitle")}</p>
                <p className="mt-1">{t("mailText")}</p>
                {canConnectMail
                  ? <Button size="sm" className="mt-3" asChild><Link href="/settings/smtp-settings">{t("mailConnect")}</Link></Button>
                  : <p className="mt-2">{t("mailAdmin")}</p>}
              </div>
            )}
            {preview?.mailReady && (
              <div className="rounded-lg bg-muted/50 p-3 text-sm" data-testid="survey-send-preview">
                <p className="font-medium">{t("willAsk", { count: preview.willAsk })}</p>
                {skipped(preview).map((line) => <p key={line} className="text-xs text-muted-foreground">{line}</p>)}
                {preview.from && <p className="mt-1 text-xs text-muted-foreground">{t("from", { name: preview.from.name, email: preview.from.email })}</p>}
                {channel === "sms" && <p className="mt-1 text-xs text-muted-foreground">{t("smsCost")}</p>}
              </div>
            )}
            {error && <p className="text-sm text-red-700 dark:text-red-300" role="alert">{error}</p>}
          </div>
        )}
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>{totals && !sending ? tc("close") : tc("cancel")}</Button>
        {!(totals && !sending) && (
          <Button onClick={() => void send()} disabled={sending || !preview?.mailReady || preview.willAsk === 0} className="gap-1.5">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {progress ? t("sending", { done: progress.done, total: progress.total }) : preview?.willAsk ? t("submit", { count: preview.willAsk }) : t("submitEmpty")}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  )
}
