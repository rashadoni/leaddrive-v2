"use client"

/**
 * «Подписан на бумаге» for a protocol, act or amendment (owner 2026-12-02, mock «Доп. соглашение»): the day on
 * paper and the scan, then the document is signed — the route is …/documents/[docId]/paper-signature. A document
 * out for e-signing may be recorded too: its links stop working. What follows (an amendment's new protocol or last
 * day) is said by the caller in `consequence`.
 */
import { useState, type DragEvent, type FormEvent } from "react"
import { useLocale, useTranslations } from "next-intl"
import { FileCheck, Loader2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Hint } from "@/components/hint"
import { formatDate } from "@/lib/format-date"

const ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
const KNOWN_ERRORS = new Set([
  "USER_REQUIRED",
  "FILE_REQUIRED",
  "SIGNED_AT_INVALID",
  "SIGNED_AT_IN_FUTURE",
  "FILE_TOO_LARGE",
  "FILE_TYPE_NOT_ALLOWED",
  "NOT_DRAFT",
  "CONTRACT_NOT_IN_FORCE",
  "CONTRACT_NOT_SIGNED",
  "NO_LINES",
  "CONFLICT",
])

/** Today in the person's own calendar, as the date input wants it. */
function localToday(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
}

/** Document dates are calendar days stored at 00:00 UTC. */
export function documentDayLabel(iso: string, locale: string): string {
  return formatDate(iso, locale, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })
}

export function DocumentPaperSignatureButton({
  contractId,
  docId,
  inSigning,
  blockedReason,
  consequence,
  onSigned,
}: {
  contractId: string
  docId: string
  /** Out for e-signing: recording it on paper ends the invitation. */
  inSigning: boolean
  /** Why it cannot be recorded yet (unsaved edits, an incomplete amendment); null — it can. */
  blockedReason: string | null
  /** What happens once it is signed, in words. */
  consequence: string
  onSigned: () => void
}) {
  const t = useTranslations("contractDocuments")
  const tc = useTranslations("common")
  const tp = useTranslations("contracts")
  const [open, setOpen] = useState(false)
  const [signedAt, setSignedAt] = useState(localToday())
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const openDialog = () => {
    setSignedAt(localToday())
    setFile(null)
    setError(null)
    setOpen(true)
  }
  const pick = (picked: File | null | undefined) => {
    setError(null)
    setFile(picked ?? null)
  }
  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault()
    pick(e.dataTransfer.files?.[0])
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!signedAt) return setError(t("paperErr_SIGNED_AT_INVALID"))
    if (!file) return setError(t("paperErr_FILE_REQUIRED"))
    setSaving(true)
    setError(null)
    try {
      const body = new FormData()
      body.set("signedAt", signedAt)
      body.set("file", file)
      const res = await fetch(`/api/v1/contracts/${encodeURIComponent(contractId)}/documents/${encodeURIComponent(docId)}/paper-signature`, { method: "POST", body })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const code = typeof json.code === "string" ? json.code : ""
        // the contract itself stands in the way — a protocol as much as an act (server contract 2026-12-05)
        setError(
          code === "CONTRACT_NOT_SIGNED" ? t("errContractNotSigned")
          : code === "CONTRACT_CLOSED" ? t("errContractClosed")
          : KNOWN_ERRORS.has(code) ? t(`paperErr_${code}` as never)
          : t("paperErr_FAILED"),
        )
        return
      }
      setOpen(false)
      onSigned()
    } catch {
      setError(t("paperErr_FAILED"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Hint text={blockedReason ?? (inSigning ? t("paperHintInSigning") : t("paperHint"))} wrap>
        <Button variant="outline" onClick={openDialog} disabled={Boolean(blockedReason)} data-testid="document-paper-open">
          <FileCheck className="mr-1 h-4 w-4" /> {t("paperOpen")}
        </Button>
      </Hint>
      <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next) }} widthClassName="max-w-[30rem]">
        <form onSubmit={submit} data-testid="document-paper-form">
          <DialogHeader>
            <DialogTitle>{t("paperTitle")}</DialogTitle>
          </DialogHeader>
          <DialogContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="doc-paper-date">{t("paperDate")}</Label>
              <Input id="doc-paper-date" type="date" className="w-44" value={signedAt} max={localToday()} onChange={(e) => { setError(null); setSignedAt(e.target.value) }} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="doc-paper-scan">{t("paperScan")}</Label>
              <label
                htmlFor="doc-paper-scan"
                onDragOver={(e) => e.preventDefault()}
                onDrop={onDrop}
                className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed px-3 py-3 text-sm hover:bg-accent/40"
              >
                <Upload className="h-4 w-4 shrink-0 text-muted-foreground" />
                {file ? <span className="min-w-0 break-all">{file.name}</span> : <span>{tp("paperSignScanDrop")} <span className="text-primary">{tp("paperSignScanPick")}</span></span>}
              </label>
              <input id="doc-paper-scan" type="file" accept={ACCEPT} className="sr-only" onChange={(e) => pick(e.target.files?.[0])} />
            </div>
            <p className="rounded-md bg-muted px-3 py-2.5 text-sm leading-relaxed" data-testid="document-paper-consequence">
              {inSigning ? `${consequence} ${t("paperLinksDie")}` : consequence}
            </p>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </DialogContent>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={saving}>{tc("cancel")}</Button>
            <Button type="submit" disabled={saving} data-testid="document-paper-submit">
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              {t("paperSubmit")}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  )
}

/** A document signed on paper: the day and the scan. */
export function DocumentPaperSignedRow({ signedAt, scan }: { signedAt: string; scan: { fileName: string; originalName: string } | null }) {
  const t = useTranslations("contractDocuments")
  const locale = useLocale()
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm" data-testid="document-paper-row">
      <span className="flex items-center gap-2">
        <FileCheck className="h-4 w-4 shrink-0 text-emerald-600" />
        {t("paperSignedLine", { date: documentDayLabel(signedAt, locale) })}
      </span>
      {scan && (
        <a href={`/uploads/contracts/${scan.fileName}`} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-primary hover:underline">
          {t("paperOpenScan")}
        </a>
      )}
    </div>
  )
}
