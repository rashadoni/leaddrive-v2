"use client"

/**
 * The signers of an envelope, as the contract card and the page of a price
 * protocol or act show and enter them (owner 2026-12-01, «Подпись с кодом в
 * WhatsApp»): the rows of the send window — name, mobile number, e-mail —
 * what each signer was sent and how it arrived, and the two things a sender
 * does about a signer who has not signed: «Напомнить» and a corrected number.
 *
 * One file for both places, so a contract and its documents are sent and
 * followed the same way. The rules of a number and an address are
 * src/lib/esign/signer-contact.ts; the server has the last word on both.
 */
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Check, Copy, Loader2, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Hint } from "@/components/hint"
import { formatSignerPhone, signerEmail } from "@/lib/esign/signer-contact"
import { formatDateTime, formatTime } from "@/lib/format-date"

/** A signer as the routes return one (src/lib/esign/signer-view.ts). */
export interface SignerView {
  id: string
  fullName: string
  email: string | null
  phone?: string | null
  order: number
  role: string
  status: string
  viewedAt?: string | null
  signedAt: string | null
  declinedAt?: string | null
  signatureMethod?: string | null
  signedIpAddress?: string | null
  codeRequired?: boolean
  code?: { verifiedAt: string; channel: string; phoneMasked: string } | null
  whatsapp?: { status: string; at: string | null; error: string | null } | null
  emailSentAt?: string | null
  remindedAt?: string | null
  nextReminderAt?: string | null
}

export interface SigningLink {
  signerId: string
  fullName: string
  email: string | null
  phone?: string | null
  signingLink: string
}

export interface SignerDraft {
  fullName: string
  phone: string
  email: string
  role: "signer" | "cc" | "copy"
  /** Filled in from the counterparty's contact card. */
  fromContact?: boolean
}

export const emptySignerDraft = (): SignerDraft => ({ fullName: "", phone: "", email: "", role: "signer" })

export type SignerDraftProblem = "name" | "no_contact" | "bad_email" | "no_email"

/** What stops the window from sending. A number's format is the server's to judge. */
export function signerDraftsProblem(rows: readonly SignerDraft[], needsEmail = false): SignerDraftProblem | null {
  for (const row of rows) {
    if (!row.fullName.trim()) return "name"
    const phone = row.phone.trim()
    const email = row.email.trim()
    if (!phone && !email) return "no_contact"
    if (email && !signerEmail(email)) return "bad_email"
    if (needsEmail && !email) return "no_email"
  }
  return null
}

/** The message key of a refusal the server sent back for a signer's contact. */
export function signerContactErrorKey(problem: string | null | undefined): string {
  if (problem === "bad_phone") return "esignSignerBadPhone"
  if (problem === "bad_email") return "esignSignerBadEmail"
  return "esignSignerContactRequired"
}

function stamp(value: string | null | undefined, locale: string): string {
  if (!value) return ""
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ""
  const today = new Date()
  const sameDay = date.toDateString() === today.toDateString()
  return sameDay
    ? formatTime(date, locale, { hour: "2-digit", minute: "2-digit" })
    : formatDateTime(date, locale, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
}

/** The rows of the send window. */
export function SignerDraftFields({
  rows,
  onChange,
  idPrefix = "signer",
  withRole = false,
}: {
  rows: SignerDraft[]
  onChange: (rows: SignerDraft[]) => void
  idPrefix?: string
  /** The contract's own window also sends copies; a document's signers all sign. */
  withRole?: boolean
}) {
  const t = useTranslations("contracts")
  const set = (index: number, patch: Partial<SignerDraft>) => onChange(rows.map((row, i) => (i === index ? { ...row, ...patch, fromContact: false } : row)))
  return (
    <div className="space-y-3" data-testid="signer-drafts">
      {rows.map((row, index) => (
        <div key={index} className="space-y-2 rounded-lg border p-3" data-testid={`signer-draft-${index}`}>
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Label htmlFor={`${idPrefix}-name-${index}`} className="text-xs">
                {t("esignSignerFullName")}
              </Label>
              <Input
                id={`${idPrefix}-name-${index}`}
                value={row.fullName}
                onChange={(e) => set(index, { fullName: e.target.value })}
                placeholder={t("esignSignerFullName")}
                className="h-9 text-sm"
              />
            </div>
            {withRole && (
              <select
                value={row.role}
                onChange={(e) => set(index, { role: e.target.value as SignerDraft["role"] })}
                aria-label={t("esignRoleSigner")}
                className="h-9 rounded border border-input bg-card px-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/20"
              >
                <option value="signer">{t("esignRoleSigner")}</option>
                <option value="cc">{t("esignRoleCc")}</option>
              </select>
            )}
            {rows.length > 1 && (
              <Hint text={t("esignRemoveSigner")}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive"
                  aria-label={t("esignRemoveSigner")}
                  onClick={() => onChange(rows.filter((_, i) => i !== index))}
                >
                  <X className="h-4 w-4" />
                </Button>
              </Hint>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="min-w-0">
              <Label htmlFor={`${idPrefix}-phone-${index}`} className="text-xs">
                {t("esignSignerPhone")}
              </Label>
              <Input
                id={`${idPrefix}-phone-${index}`}
                value={row.phone}
                onChange={(e) => set(index, { phone: e.target.value })}
                placeholder={t("esignSignerPhonePlaceholder")}
                inputMode="tel"
                autoComplete="off"
                className="h-9 text-sm"
              />
            </div>
            <div className="min-w-0">
              <Label htmlFor={`${idPrefix}-email-${index}`} className="text-xs">
                {t("esignSignerEmail")}
              </Label>
              <Input
                id={`${idPrefix}-email-${index}`}
                value={row.email}
                onChange={(e) => set(index, { email: e.target.value })}
                placeholder={t("esignSignerEmail")}
                type="email"
                autoComplete="off"
                className="h-9 text-sm"
              />
            </div>
          </div>
          {row.fromContact && <p className="text-xs text-muted-foreground">{t("esignFromContact")}</p>}
        </div>
      ))}
      {rows.length < 10 && (
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...rows, emptySignerDraft()])}>
          <Plus className="mr-1 h-3.5 w-3.5" /> {t("esignAddSigner")}
        </Button>
      )}
    </div>
  )
}

const MARK = "rounded-full px-2 py-0.5 text-[11px] font-medium"
const MARK_GOOD = `${MARK} bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200`
const MARK_BAD = `${MARK} bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200`
const MARK_PLAIN = `${MARK} bg-muted text-foreground`

/** What was sent to a signer and what came of it: one pill per channel. */
export function SignerDeliveryMarks({ signer }: { signer: SignerView }) {
  const t = useTranslations("contracts")
  const locale = useLocale()
  const wa = signer.whatsapp
  const marks: Array<{ key: string; className: string; text: string }> = []
  if (wa) {
    const time = stamp(wa.at, locale)
    if (wa.status === "delivered") marks.push({ key: "wa", className: MARK_GOOD, text: t("esignWaDelivered", { time }) })
    else if (wa.status === "read") marks.push({ key: "wa", className: MARK_GOOD, text: t("esignWaRead", { time }) })
    else if (wa.status === "sent") marks.push({ key: "wa", className: MARK_PLAIN, text: t("esignWaSent") })
    else if (wa.status === "failed") marks.push({ key: "wa", className: MARK_BAD, text: t("esignWaFailed") })
    else marks.push({ key: "wa", className: MARK_PLAIN, text: t("esignWaUnavailable") })
  }
  if (signer.emailSentAt) marks.push({ key: "email", className: MARK_PLAIN, text: t("esignEmailSent") })
  else if (signer.email && !wa) marks.push({ key: "email", className: MARK_PLAIN, text: t("esignEmailNotSent") })
  if (marks.length === 0) return null
  return (
    <span className="flex flex-wrap gap-1.5" data-testid={`signer-delivery-${signer.id}`}>
      {marks.map((mark) => (
        <span key={mark.key} className={mark.className}>
          {mark.text}
        </span>
      ))}
    </span>
  )
}

/** After «send»: who was sent what — instead of a window of long links. */
export function SignersSentList({ signers, links }: { signers: SignerView[]; links: SigningLink[] }) {
  const t = useTranslations("contracts")
  const [copied, setCopied] = useState<string | null>(null)
  const copy = async (link: SigningLink) => {
    try {
      await navigator.clipboard.writeText(link.signingLink)
      setCopied(link.signerId)
    } catch {
      setCopied(null)
    }
  }
  return (
    <div className="space-y-2" data-testid="signers-sent">
      {signers.map((signer) => {
        const link = links.find((l) => l.signerId === signer.id)
        return (
          <div key={signer.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="break-words text-sm font-medium">{signer.fullName}</p>
              <p className="break-words text-xs text-muted-foreground">
                {[formatSignerPhone(signer.phone), signer.email].filter(Boolean).join(" · ")}
              </p>
              <SignerDeliveryMarks signer={signer} />
            </div>
            {link && (
              <Hint text={t("esignCopyLinkHint")}>
                <Button size="sm" variant="outline" className="h-8 shrink-0 text-xs" onClick={() => copy(link)}>
                  {copied === link.signerId ? <Check className="mr-1 h-3 w-3 text-green-600" /> : <Copy className="mr-1 h-3 w-3" />}
                  {copied === link.signerId ? t("esignCopied") : t("esignCopyLink")}
                </Button>
              </Hint>
            )}
          </div>
        )
      })}
    </div>
  )
}

const WAITING = ["sent", "viewed"]

/**
 * One signer of an envelope on the card: where they stand, how they were
 * reached, and — while the envelope is out and the reader may change contracts
 * — «Напомнить» and a corrected number.
 */
export function SignerLine({
  signer,
  statusLabel,
  statusClassName,
  actionsUrl,
  openFix = false,
  viaDocuSign = false,
  onChanged,
}: {
  signer: SignerView
  statusLabel: string
  statusClassName?: string
  /** `…/esign/<envelopeId>/signers` — absent when nothing may be done (closed envelope, reader). */
  actionsUrl?: string | null
  /** Open the number's window at once: the person came here by «Nömrəni düzəlt». */
  openFix?: boolean
  /** Out at DocuSign: DocuSign writes to the signer and takes the signature — no link, number or code of ours. */
  viaDocuSign?: boolean
  onChanged?: () => void
}) {
  const t = useTranslations("contracts")
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ kind: "ok" | "error"; text: string } | null>(null)
  const [fixing, setFixing] = useState(openFix)
  const waiting = signer.role === "signer" && WAITING.includes(signer.status)
  const nextReminder = signer.nextReminderAt && new Date(signer.nextReminderAt).getTime() > Date.now() ? signer.nextReminderAt : null

  const remind = async () => {
    if (!actionsUrl) return
    setBusy(true)
    setNote(null)
    try {
      const res = await fetch(`${actionsUrl}/${encodeURIComponent(signer.id)}`, { method: "POST" })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success) {
        setNote({ kind: "ok", text: t("esignRemindedNow") })
        onChanged?.()
      } else if (json?.code === "REMINDED_RECENTLY") {
        setNote({ kind: "error", text: t("esignRemindLater", { time: stamp(json.nextReminderAt, locale) }) })
      } else if (json?.code === "OUT_OF_ORDER") {
        setNote({ kind: "error", text: t("esignRemindOutOfOrder") })
      } else {
        setNote({ kind: "error", text: t("esignRemindError") })
      }
    } catch {
      setNote({ kind: "error", text: t("esignRemindError") })
    } finally {
      setBusy(false)
    }
  }

  const address = [formatSignerPhone(signer.phone), signer.email].filter(Boolean).join(" · ")
  return (
    <div className="flex flex-wrap items-start justify-between gap-2 py-2 text-xs" data-testid={`signer-line-${signer.id}`}>
      <div className="min-w-0 flex-1 basis-56 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={statusClassName ?? MARK_PLAIN}>{statusLabel}</span>
          <span className="break-words text-sm font-medium">{signer.fullName}</span>
          {signer.role !== "signer" && <span className="text-muted-foreground">({t("esignRoleCc")})</span>}
        </div>
        {address && <p className="break-words text-muted-foreground">{address}</p>}
        {signer.signedAt ? (
          <p className="text-muted-foreground" data-testid={`signer-signed-${signer.id}`}>
            {t("esignSignedAt")}: {formatDateTime(signer.signedAt, locale)}
            {" · "}
            {viaDocuSign ? t("esignByDocuSign") : signer.code ? t("esignCodeConfirmed", { phone: signer.code.phoneMasked }) : t("esignNoCode")}
          </p>
        ) : signer.declinedAt ? (
          <p className="text-destructive">
            {t("esignDeclinedAt")}: {formatDateTime(signer.declinedAt, locale)}
          </p>
        ) : (
          waiting && (
            <p className="text-muted-foreground">
              {signer.viewedAt ? t("esignOpenedAt", { time: stamp(signer.viewedAt, locale) }) : t("esignNotOpened")}
              {signer.codeRequired ? ` · ${t("esignWillAskCode")}` : ""}
            </p>
          )
        )}
        {!signer.signedAt && !viaDocuSign && <SignerDeliveryMarks signer={signer} />}
        {note && <p className={note.kind === "ok" ? "text-emerald-700 dark:text-emerald-300" : "text-destructive"}>{note.text}</p>}
      </div>
      {waiting && actionsUrl && (
        <div className="flex flex-wrap gap-1.5">
          <Hint text={nextReminder ? t("esignRemindLater", { time: stamp(nextReminder, locale) }) : t(viaDocuSign ? "esignRemindDocuSignHint" : "esignRemindHint")} wrap>
            <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy || Boolean(nextReminder)} onClick={remind} data-testid={`signer-remind-${signer.id}`}>
              {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
              {t("esignRemind")}
            </Button>
          </Hint>
          {!viaDocuSign && <Hint text={t("esignFixHint")}>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setFixing(true)} data-testid={`signer-fix-${signer.id}`}>
              {t("esignFixNumber")}
            </Button>
          </Hint>}
        </div>
      )}
      {fixing && actionsUrl && (
        <FixSignerDialog
          signer={signer}
          url={`${actionsUrl}/${encodeURIComponent(signer.id)}`}
          onClose={() => setFixing(false)}
          onSaved={() => {
            setFixing(false)
            setNote({ kind: "ok", text: t("esignFixed") })
            onChanged?.()
          }}
        />
      )}
    </div>
  )
}

/** A corrected number or address: saved, and the link goes to it at once. */
function FixSignerDialog({ signer, url, onClose, onSaved }: { signer: SignerView; url: string; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("contracts")
  const [phone, setPhone] = useState(formatSignerPhone(signer.phone))
  const [email, setEmail] = useState(signer.email ?? "")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    if (!phone.trim() && !email.trim()) {
      setError(t("esignSignerContactRequired"))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone.trim() || null, email: email.trim() || null }),
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success) onSaved()
      else setError(json?.code === "SIGNER_CONTACT" ? t(signerContactErrorKey(json.problem)) : t("esignFixError"))
    } catch {
      setError(t("esignFixError"))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }} widthClassName="max-w-md">
      <DialogHeader>
        <DialogTitle>{t("esignFixTitle", { name: signer.fullName })}</DialogTitle>
      </DialogHeader>
      <DialogContent>
        <div className="space-y-3">
          <div>
            <Label htmlFor="fix-signer-phone" className="text-xs">{t("esignSignerPhone")}</Label>
            <Input id="fix-signer-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={t("esignSignerPhonePlaceholder")} inputMode="tel" className="h-9 text-sm" />
          </div>
          <div>
            <Label htmlFor="fix-signer-email" className="text-xs">{t("esignSignerEmail")}</Label>
            <Input id="fix-signer-email" value={email} onChange={(e) => setEmail(e.target.value)} type="email" className="h-9 text-sm" />
          </div>
          <p className="text-xs text-muted-foreground">{t("esignFixExplain")}</p>
          {!phone.trim() && <p className="text-xs text-amber-700 dark:text-amber-300">{t("esignNoPhoneNote")}</p>}
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
      </DialogContent>
      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onClose} disabled={busy}>
          {t("esignFixCancel")}
        </Button>
        <Button onClick={save} disabled={busy} data-testid="signer-fix-save">
          {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
          {t("esignFixSave")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
