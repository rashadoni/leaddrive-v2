"use client"

/**
 * «Файлы» and «История» on the contract card (owner 2026-12-02, mock «Договор после подписи»,
 * «Давай»). Both lived only in the list's quick view; on the card the files say what they are — a
 * signed scan, an attachment, a letter — and the history is said in words, built from the facts
 * (src/lib/clm/contract-timeline.ts), not from field names of the audit log.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Download, Loader2, Upload } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { formatDate } from "@/lib/format-date"
import type { DatedEvent } from "@/lib/clm/contract-timeline"

type Translate = (key: string, values?: Record<string, string | number>) => string

interface FileRow {
  id: string
  fileName: string
  originalName: string
  fileSize: number
  purpose: string
  createdAt: string
}

const LOCKED = new Set(["signed_copy", "termination_copy", "document_copy"])
const KIND_TONE: Record<string, string> = {
  signed_copy: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
  document_copy: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
  termination_copy: "bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300",
  letter: "bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300",
  attachment: "bg-muted text-foreground",
}

const sizeText = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)

export function ContractFiles({ contractId, canWrite, canDelete, onCount }: { contractId: string; canWrite: boolean; canDelete: boolean; onCount?: (count: number) => void }) {
  const t = useTranslations("contractFiles") as unknown as Translate
  const locale = useLocale()
  const [files, setFiles] = useState<FileRow[] | null>(null)
  // a read that failed is not «no files» (audit 2026-12-05)
  const [failed, setFailed] = useState(false)
  const [kind, setKind] = useState<"attachment" | "letter">("attachment")
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/contracts/${contractId}/files`)
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success || !Array.isArray(json.data)) throw new Error("load")
      const rows: FileRow[] = json.data
      setFiles(rows)
      setFailed(false)
      onCount?.(rows.length)
    } catch {
      setFailed(true)
      setFiles((prev) => prev ?? [])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contractId])

  useEffect(() => {
    void load()
  }, [load])

  const upload = async (file: File) => {
    setBusy(true)
    try {
      const form = new FormData()
      form.append("file", file)
      form.append("purpose", kind)
      const res = await fetch(`/api/v1/contracts/${contractId}/files`, { method: "POST", body: form })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        toast.error(t(/large/i.test(String(json.error)) ? "errTooLarge" : /type|extension/i.test(String(json.error)) ? "errType" : "errUpload"))
        return
      }
      toast.success(t("uploaded"))
      await load()
    } catch {
      toast.error(t("errUpload"))
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ""
    }
  }

  const remove = async (id: string) => {
    setBusy(true)
    try {
      const res = await fetch(`/api/v1/contracts/${contractId}/files/${id}`, { method: "DELETE" })
      if (!res.ok) {
        toast.error(t("errDelete"))
        return
      }
      setConfirm(null)
      await load()
    } catch {
      toast.error(t("errDelete"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3" data-testid="contract-files">
      {canWrite && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {t("kindLabel")}
            <select value={kind} onChange={(e) => setKind(e.target.value as "attachment" | "letter")} className="h-8 rounded-lg border border-input bg-card px-2 text-sm text-foreground">
              <option value="attachment">{t("kind_attachment")}</option>
              <option value="letter">{t("kind_letter")}</option>
            </select>
          </label>
          <input ref={input} type="file" className="hidden" data-testid="contract-file-input" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f) }} />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Upload className="mr-1 h-3.5 w-3.5" />}
            {t("add")}
          </Button>
          <span className="text-xs text-muted-foreground">{t("limits")}</span>
        </div>
      )}
      {files === null ? (
        <div className="flex justify-center py-3 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /></div>
      ) : failed && files.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="contract-files-load-failed">
          <p role="alert" className="text-destructive">{t("loadFailed")}</p>
          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => void load()} data-testid="contract-files-retry">{t("retry")}</Button>
        </div>
      ) : files.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <div className="space-y-1.5">
          {files.map((file) => (
            <div key={file.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-sm" data-testid={`contract-file-${file.id}`}>
              <a href={`/uploads/contracts/${file.fileName}`} download={file.originalName} className="flex min-w-0 flex-1 basis-56 items-center gap-1.5 font-semibold hover:underline">
                <Download className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="line-clamp-2 [overflow-wrap:anywhere]">{file.originalName}</span>
              </a>
              <span className={cn("rounded-md px-1.5 py-px text-xs font-semibold", KIND_TONE[file.purpose] ?? KIND_TONE.attachment)}>{t(`kind_${KIND_TONE[file.purpose] ? file.purpose : "attachment"}`)}</span>
              <span className="text-xs text-muted-foreground">{formatDate(file.createdAt, locale, { day: "2-digit", month: "2-digit", year: "numeric" })} · {sizeText(file.fileSize)}</span>
              {canDelete && !LOCKED.has(file.purpose) && (confirm === file.id ? (
                <span className="flex items-center gap-1.5 text-xs">
                  {t("deleteConfirm")}
                  <Button size="sm" variant="destructive" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void remove(file.id)}>{t("delete")}</Button>
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setConfirm(null)}>{t("keep")}</Button>
                </span>
              ) : (
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-destructive" onClick={() => setConfirm(file.id)}>{t("delete")}</Button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function documentName(t: Translate, document: { kind: string; number: number } | null): string {
  if (!document) return t("theContract")
  const key = { acceptance_act: "docAct", price_protocol: "docProtocol", amendment: "docAmendment" }[document.kind] ?? "docOther"
  return t(key, { number: document.number })
}

/** One event in words. */
export function timelineText(t: Translate, event: DatedEvent, day: (iso: string) => string): string {
  const who = "who" in event && event.who ? event.who : t("someone")
  switch (event.kind) {
    case "created": return t("created", { who })
    case "approved": return t("approved", { who, stage: event.stage })
    case "returned": return t("returned", { who, stage: event.stage })
    case "sent_for_signature": return t("sentForSignature", { document: documentName(t, event.document) })
    case "signed_by": return t("signedBy", { who: event.who, document: documentName(t, event.document) })
    case "declined_by": return t("declinedBy", { who: event.who, document: documentName(t, event.document) })
    case "signed_all": return t("signedAll", { document: documentName(t, event.document) })
    case "signed_on_paper": return t("signedOnPaper", { who })
    case "document_created": return t("documentCreated", { document: documentName(t, event.document) })
    case "document_signed": return t("documentSigned", { document: documentName(t, event.document) })
    case "document_signed_on_paper": return t("documentSignedOnPaper", { document: documentName(t, event.document), who })
    case "protocol_from_amendment": return t("protocolFromAmendment", { document: documentName(t, event.document), number: event.amendment })
    case "invoice_issued": return t("invoiceIssued", { number: event.number, amount: `${event.amount} ${event.currency}` })
    case "invoice_paid": return t("invoicePaid", { number: event.number, amount: `${event.amount} ${event.currency}` })
    case "file_added": return t(event.purpose === "letter" ? "letterAdded" : "fileAdded", { name: event.name, who })
    case "deadline_done": return event.next ? t("deadlineDoneNext", { label: event.label, who, date: day(event.next) }) : t("deadlineDone", { label: event.label, who })
    case "deadline_event": return t("deadlineEvent", { label: event.label, who, date: event.next ? day(event.next) : "—" })
    case "terminated": return t("terminated", { who })
    case "cancelled": return t("cancelled", { who })
    case "auto_renewed": return t("autoRenewed", { date: event.until ? day(event.until) : "—" })
    case "renewal_created": return t("renewalCreated", { number: event.number ?? "—" })
    case "letter_sent":
      return t(event.via === "paper" ? "letterPaper" : event.emailFailed ? "letterEmailFailed" : "letterEmailed", {
        letter: t(`letterKind_${event.letter}`),
        number: event.number,
        to: event.to ?? "—",
        who,
      })
  }
}

export function ContractHistory({ contractId, onLatest }: { contractId: string; onLatest?: (text: string | null) => void }) {
  const t = useTranslations("contractTimeline") as unknown as Translate
  const locale = useLocale()
  const [events, setEvents] = useState<DatedEvent[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [all, setAll] = useState(false)
  const day = useCallback((value: string) => formatDate(value, locale, { day: "2-digit", month: "2-digit", year: "numeric" }), [locale])

  useEffect(() => {
    let alive = true
    fetch(`/api/v1/contracts/${contractId}/timeline`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!alive) return
        if (!Array.isArray(json?.data)) throw new Error("load")
        const rows: DatedEvent[] = json.data
        setEvents(rows)
        setFailed(false)
        onLatest?.(rows[0] ? `${day(rows[0].at)} — ${timelineText(t, rows[0], day)}` : null)
      })
      .catch(() => {
        if (!alive) return
        setFailed(true)
        setEvents((prev) => prev ?? [])
      })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contractId, attempt])

  if (failed && (events === null || events.length === 0)) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="contract-history-load-failed">
        <p role="alert" className="text-destructive">{t("loadFailed")}</p>
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setAttempt((n) => n + 1)} data-testid="contract-history-retry">{t("retry")}</Button>
      </div>
    )
  }
  if (events === null) return <div className="flex justify-center py-3 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /></div>
  if (events.length === 0) return <p className="text-sm text-muted-foreground">{t("empty")}</p>
  const shown = all ? events : events.slice(0, 8)
  return (
    <div data-testid="contract-history">
      {shown.map((event, index) => (
        <div key={`${event.at}-${index}`} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 border-t py-2 text-sm first:border-t-0">
          <span className="text-xs font-semibold text-muted-foreground">{day(event.at)}</span>
          <span>{timelineText(t, event, day)}</span>
        </div>
      ))}
      {events.length > 8 && (
        <Button size="sm" variant="ghost" className="mt-1 h-7 px-2 text-xs" onClick={() => setAll(!all)}>
          {all ? t("showLess") : t("showAll", { count: events.length })}
        </Button>
      )}
    </div>
  )
}
