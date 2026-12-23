"use client"

import { useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { AlertTriangle, CheckCircle2, Loader2, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { LETTERS_PER_CALL } from "@/lib/events/participants"

export type EventInvitation = { mailReady: boolean; fromName: string; fromEmail: string | null; subject: string }
export type InviteTotals = { sent: number; refused: number; failed: number; noEmail: number }

export class InviteRefused extends Error {
  constructor(readonly code: string, readonly fields: string[] = []) { super(code) }
}

/** Writes to the named guests part by part. Throws `InviteRefused` when the server would not write to anybody. */
export async function inviteGuests(
  eventId: string,
  participantIds: string[],
  letter: { subject?: string; message?: string },
  onProgress?: (done: number) => void,
): Promise<InviteTotals> {
  const totals: InviteTotals = { sent: 0, refused: 0, failed: 0, noEmail: 0 }
  for (let from = 0; from < participantIds.length; from += LETTERS_PER_CALL) {
    const part = participantIds.slice(from, from + LETTERS_PER_CALL)
    const res = await fetch(`/api/v1/events/${eventId}/participants`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "send_invites", participantIds: part, ...letter }),
    })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.success) {
      // Some of the letters may already have left: they are said, and the refusal after them too.
      if (from === 0) throw new InviteRefused(String(json?.code ?? "UNKNOWN"), Array.isArray(json?.fields) ? json.fields : [])
      totals.failed += participantIds.length - from
      return totals
    }
    for (const key of ["sent", "refused", "failed", "noEmail"] as const) totals[key] += Number(json.data?.[key] ?? 0)
    onProgress?.(Math.min(participantIds.length, from + part.length))
  }
  return totals
}

export function splitAddresses(text: string): string[] {
  const seen = new Set<string>()
  const addresses: string[] = []
  for (const raw of text.split(/[\s,;]+/)) {
    const address = raw.trim()
    const key = address.toLowerCase()
    if (!address || seen.has(key)) continue
    seen.add(key)
    addresses.push(address)
  }
  return addresses
}

/** What happened to the letters, in words: every number that is not zero. */
export function useInviteResultText() {
  const t = useTranslations("events.invite")
  return (totals: InviteTotals) =>
    [
      t("resultSent", { count: totals.sent }),
      totals.refused > 0 ? t("resultRefused", { count: totals.refused }) : "",
      totals.failed > 0 ? t("resultFailed", { count: totals.failed }) : "",
      totals.noEmail > 0 ? t("resultNoEmail", { count: totals.noEmail }) : "",
    ].filter(Boolean).join(" ")
}

export function useInviteRefusalText() {
  const t = useTranslations("events.invite")
  return (error: unknown) => {
    if (!(error instanceof InviteRefused)) return t("refusedUnknown")
    if (error.code === "MAIL_NOT_CONNECTED") return t("refusedMail")
    if (error.code === "REGISTRATION_CLOSED") return t("refusedClosed")
    if (error.code === "UNFILLED_FIELDS") return t("refusedFields", { fields: error.fields.map((field) => `{{${field}}}`).join(", ") })
    return t("refusedUnknown")
  }
}

/**
 * «Отправить приглашения»: to whom, with what words, from which address — and what happened after. The
 * guests on the list without a letter are counted; more addresses are added right here.
 */
export function InviteDialog({ eventId, open, onOpenChange, waiting, invitation, canConnectMail, onChanged }: {
  eventId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Guests with an address and no letter yet. */
  waiting: string[]
  invitation: EventInvitation
  canConnectMail: boolean
  onChanged: () => void | Promise<void>
}) {
  const t = useTranslations("events.invite")
  const tc = useTranslations("common")
  const resultText = useInviteResultText()
  const refusalText = useInviteRefusalText()
  const [addresses, setAddresses] = useState("")
  const [subject, setSubject] = useState(invitation.subject)
  const [message, setMessage] = useState("")
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState("")
  const [notes, setNotes] = useState<string[]>([])
  const [result, setResult] = useState("")

  const added = splitAddresses(addresses)
  const recipients = waiting.length + added.length
  const sending = progress !== null

  const send = async () => {
    setError("")
    setNotes([])
    setProgress({ done: 0, total: recipients })
    try {
      const ids = [...waiting]
      if (added.length > 0) {
        const res = await fetch(`/api/v1/events/${eventId}/participants`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(added.map((email) => ({ name: email.split("@")[0] || email, email }))),
        })
        const json = await res.json().catch(() => null)
        const refused: Array<{ guest: string; code: string }> = Array.isArray(json?.refused) ? json.refused : []
        const invalid = refused.filter((row) => row.code !== "ALREADY_ON_LIST").map((row) => row.guest)
        const already = refused.filter((row) => row.code === "ALREADY_ON_LIST").map((row) => row.guest)
        setNotes([
          invalid.length > 0 ? t("addressesInvalid", { list: invalid.join(", ") }) : "",
          already.length > 0 ? t("addressesAlready", { list: already.join(", ") }) : "",
        ].filter(Boolean))
        if (!res.ok && refused.length === 0) throw new InviteRefused("UNKNOWN")
        if (Array.isArray(json?.data)) ids.push(...json.data.map((row: { id: string }) => row.id))
      }
      if (ids.length === 0) {
        setError(t("nobody"))
        return
      }
      setProgress({ done: 0, total: ids.length })
      const totals = await inviteGuests(eventId, ids, { subject: subject.trim() || undefined, message: message.trim() || undefined }, (done) => setProgress({ done, total: ids.length }))
      setAddresses("")
      setResult(resultText(totals))
    } catch (failure) {
      setError(refusalText(failure))
    } finally {
      setProgress(null)
      await onChanged()
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!sending) onOpenChange(next) }}>
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription>{t("intro")}</DialogDescription>
      </DialogHeader>
      <DialogContent>
        {result ? (
          <div className="space-y-3" role="status">
            <p className="flex items-start gap-2 text-sm"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />{result}</p>
            {notes.map((note) => <p key={note} className="text-sm text-muted-foreground">{note}</p>)}
          </div>
        ) : !invitation.mailReady ? (
          <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/30 dark:text-red-100" role="alert">
            <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" />{t("mailTitle")}</p>
            <p className="mt-1">{t("mailText")}</p>
            {canConnectMail
              ? <Button size="sm" className="mt-3" asChild><Link href="/settings/smtp-settings">{t("mailConnect")}</Link></Button>
              : <p className="mt-2">{t("mailAdmin")}</p>}
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-sm">
              {waiting.length > 0 ? t("toWaiting", { count: waiting.length }) : t("toNobody")}
              <span className="block text-xs text-muted-foreground">{t("from", { name: invitation.fromName, email: invitation.fromEmail ?? "" })}</span>
            </p>
            <div>
              <Label htmlFor="invite-addresses">{t("addressesLabel")}</Label>
              <Textarea id="invite-addresses" className="mt-1" rows={2} value={addresses} onChange={(e) => setAddresses(e.target.value)} placeholder="aynur@example.az, orxan@example.az" />
            </div>
            <div>
              <Label htmlFor="invite-subject">{t("subjectLabel")}</Label>
              <Input id="invite-subject" className="mt-1" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="invite-message">{t("messageLabel")}</Label>
              <Textarea id="invite-message" className="mt-1" rows={4} maxLength={3000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={t("messagePlaceholder")} />
              <p className="mt-1 text-xs text-muted-foreground">{t("letterNote")}</p>
            </div>
            {notes.map((note) => <p key={note} className="text-sm text-amber-700 dark:text-amber-300">{note}</p>)}
            {error && <p className="text-sm text-red-700 dark:text-red-300" role="alert">{error}</p>}
          </div>
        )}
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>{result ? tc("close") : tc("cancel")}</Button>
        {!result && invitation.mailReady && (
          <Button onClick={() => void send()} disabled={sending || recipients === 0} className="gap-1.5">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {progress ? t("sending", { done: progress.done, total: progress.total }) : t("send", { count: recipients })}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  )
}
