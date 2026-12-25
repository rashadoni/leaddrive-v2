"use client"

/**
 * Personnel → an employee's card → «Sənədlər» (src/lib/mtm/employee-documents.ts): what was sent to the person for
 * signature and the files HR keeps for them. Sending is the same wall of tiles and steps as the menu page
 * (attendance-document-send.tsx), with the person already known.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { FileText, Paperclip, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { DOCUMENTS_API as BASE, FilePick, Notice, documentProblemKey, useDay } from "@/components/mtm/attendance-document-parts"
import { CertificateDone, CertificateList, CertificateMaker, useCertificates, type CertificateStart } from "@/components/mtm/attendance-certificates"
import { SentDocuments } from "@/components/mtm/attendance-document-list"
import { DocumentSend, DocumentWall, type DocumentChoices, type SendStart } from "@/components/mtm/attendance-document-send"
import type { CertificateRow } from "@/lib/mtm/certificates-store"
import { EMPLOYEE_FILE_MAX_BYTES } from "@/lib/mtm/employee-documents"

function Card({ title, action, children, testId }: { title: string; action?: ReactNode; children: ReactNode; testId?: string }) {
  return <section className="rounded-2xl border bg-card p-4 sm:p-5" data-testid={testId}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-lg font-bold">{title}</h3>{action}
    </div>
    {children}
  </section>
}

type FileRow = { id: string; title: string; fileName: string; mimeType: string; fileSize: number; createdAt: string; uploadedBy: string | null }

/** The card's «Sənədlər» tab. */
export function EmployeeDocumentsPanel({ agentId, name, sendNow = false }: { agentId: string; name: string; /** Opens on the send form: the card's «Sənəd göndər». */ sendNow?: boolean }) {
  const t = useTranslations("personnelDocuments"), when = useDay()
  const [choices, setChoices] = useState<DocumentChoices | null>(null), [files, setFiles] = useState<{ files: FileRow[]; manageable: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null), [sending, setSending] = useState<"wall" | SendStart | null>(sendNow ? "wall" : null), [notice, setNotice] = useState<string | null>(null)
  const [upload, setUpload] = useState<File | null>(null), [uploadTitle, setUploadTitle] = useState(""), [uploading, setUploading] = useState(false), [fileError, setFileError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement | null>(null)
  const certificates = useCertificates(agentId), [making, setMaking] = useState<CertificateStart | null>(null), [made, setMade] = useState<CertificateRow | null>(null)
  const load = useCallback(async () => {
    setError(null)
    try {
      const [docs, kept] = await Promise.all([
        fetch(`${BASE}/employees/${encodeURIComponent(agentId)}/documents`, { cache: "no-store" }).then(async response => ({ ok: response.ok, body: await response.json().catch(() => null) })),
        fetch(`${BASE}/employees/${encodeURIComponent(agentId)}/files`, { cache: "no-store" }).then(async response => ({ ok: response.ok, body: await response.json().catch(() => null) })),
      ])
      if (!docs.ok || !kept.ok) { setError(t(documentProblemKey(docs.body?.code ?? kept.body?.code))); return }
      setChoices(docs.body.data as DocumentChoices); setFiles(kept.body.data)
    } catch { setError(t("errors.failed")) }
  }, [agentId, t])
  useEffect(() => { void load() }, [load])

  const addFile = async () => {
    if (!upload) { setFileError(t("errors.fileMissing")); return }
    if (upload.size > EMPLOYEE_FILE_MAX_BYTES) { setFileError(t("errors.fileTooLarge")); return }
    setUploading(true); setFileError(null)
    try {
      const form = new FormData(); form.set("file", upload); if (uploadTitle.trim()) form.set("title", uploadTitle.trim())
      const response = await fetch(`${BASE}/employees/${encodeURIComponent(agentId)}/files`, { method: "POST", body: form })
      const body = await response.json().catch(() => null)
      if (!response.ok) { setFileError(t(documentProblemKey(body?.code, body?.problem))); return }
      setUpload(null); setUploadTitle(""); if (input.current) input.current.value = ""
      await load()
    } catch { setFileError(t("errors.failed")) }
    finally { setUploading(false) }
  }
  const removeFile = async (row: FileRow) => {
    if (!window.confirm(t("removeConfirm", { title: row.title }))) return
    const response = await fetch(`${BASE}/employees/${encodeURIComponent(agentId)}/files/${encodeURIComponent(row.id)}`, { method: "DELETE" }).catch(() => null)
    const body = await response?.json().catch(() => null)
    if (!response?.ok) { setFileError(t(documentProblemKey(body?.code))); return }
    await load()
  }

  // Issued and not with anybody yet: what the leave tile offers here.
  const orders = useMemo(() => (choices?.leaveOrders ?? []).filter(order => !order.sent).map(({ id, number, from, to, days }) => ({ id, number, from, to, days, employee: { id: agentId, name } })), [agentId, choices, name])

  if (error) return <Notice tone="error" testId="documents-error">{error}</Notice>
  if (!choices || !files) return <p className="text-sm text-muted-foreground">{t("loading")}</p>
  return <div className="space-y-5" data-testid="documents-panel">
    {!choices.manageable ? <Notice tone="warn" testId="documents-own">{t("errors.ownCard")}</Notice> : null}
    {notice ? <Notice tone="ok" testId="documents-sent">{notice}</Notice> : null}
    {made ? <CertificateDone row={made} /> : null}
    {making && certificates.page ? <CertificateMaker key={making.ask?.id ?? making.kind} start={making} page={certificates.page} onClose={() => setMaking(null)} onDone={row => { setMaking(null); setMade(row); void certificates.load() }} />
      : !sending ? null : !choices.reachable.phone && !choices.reachable.email ? <Notice tone="error" testId="send-no-contact">{t("errors.noContact")}</Notice>
      : sending === "wall" ? <Card title={t("whatTitleFor", { name })} action={<Button type="button" variant="ghost" className="min-h-11 rounded-full" onClick={() => setSending(null)}>{t("cancel")}</Button>}>
        <DocumentWall person orders={orders} savedTemplates={choices.savedTemplates} seesPay={choices.templates.contract !== null} onCertificate={certificates.page ? kind => { setSending(null); setMade(null); setMaking({ kind, person: { id: agentId, name } }) } : undefined} onPick={doc => setSending({ doc })} /></Card>
      : <DocumentSend key={`${sending.doc}:${sending.title ?? ""}`} start={sending} person={{ id: agentId, name }} loaded={choices} people={[]} orders={orders} savedTemplates={choices.savedTemplates} onClose={() => setSending(null)} onSent={text => { setSending(null); setNotice(text); void load() }} />}
    <Card title={t("sentTitle")} testId="documents-sent-card"
      action={choices.manageable && !sending ? <Button type="button" className="min-h-11 rounded-full px-5" data-testid="document-send-open" onClick={() => { setSending("wall"); setNotice(null) }}><Send className="mr-2 h-4 w-4" aria-hidden="true" />{t("sendButton")}</Button> : null}>
      <SentDocuments onCard documents={choices.documents} savedTemplates={choices.savedTemplates} onChanged={() => void load()} onResend={start => { setNotice(null); setSending(start) }} onNotice={setNotice} />
    </Card>
    {certificates.page && (certificates.page.waiting.length || certificates.page.done.length) ? <Card title={t("certificatesTitle")} testId="documents-certificates-card"><CertificateList onCard page={certificates.page} onMake={row => { setSending(null); setMade(null); setMaking({ kind: row.kind, ask: row }) }} onChanged={() => void certificates.load()} /></Card> : null}
    <Card title={t("filesTitle")} testId="documents-files-card">
      <div className="space-y-3">
        {files.manageable ? <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div className="min-w-0 space-y-1.5 text-sm"><span className="block font-medium">{t("chooseAnyFile")}</span>
            <FilePick inputRef={input} accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp" file={upload} disabled={uploading} testId="file-input" onPick={setUpload} /></div>
          <label className="space-y-1.5 text-sm"><span className="font-medium">{t("fileTitle")}</span>
            <Input className="min-h-11" maxLength={200} placeholder={t("fileTitlePlaceholder")} value={uploadTitle} disabled={uploading} onChange={event => setUploadTitle(event.target.value)} data-testid="file-title" /></label>
          <Button type="button" variant="outline" className="min-h-11 rounded-full" data-testid="file-add" disabled={uploading} onClick={() => void addFile()}><Paperclip className="mr-2 h-4 w-4" aria-hidden="true" />{t(uploading ? "adding" : "addFile")}</Button>
          <p className="text-xs text-muted-foreground sm:col-span-3">{t("fileHint")}</p>
        </div> : null}
        {fileError ? <Notice tone="error" testId="file-error">{fileError}</Notice> : null}
        {files.files.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="files-empty">{t("noFiles")}</p> : <ul className="divide-y">
          {files.files.map(row => <li key={row.id} className="flex flex-wrap items-center gap-3 py-3" data-testid="file-row">
            <FileText className="hidden h-5 w-5 shrink-0 text-muted-foreground sm:block" aria-hidden="true" />
            <div className="min-w-0 flex-[1_1_16rem]"><p className="font-medium leading-snug">{row.title}</p>
              <p className="text-sm text-muted-foreground">{t("uploadedOn", { date: when.day(row.createdAt) })}{row.uploadedBy ? ` · ${row.uploadedBy}` : ""} · {t("sealed")}</p></div>
            <div className="flex gap-2">
              <Button asChild size="sm" variant="ghost" className="min-h-9 rounded-full"><a href={`${BASE}/employees/${encodeURIComponent(agentId)}/files/${encodeURIComponent(row.id)}`} target="_blank" rel="noreferrer" data-testid="file-open">{t("open")}</a></Button>
              {files.manageable ? <Button type="button" size="sm" variant="ghost" className="min-h-9 rounded-full text-destructive" data-testid="file-remove" onClick={() => void removeFile(row)}>{t("remove")}</Button> : null}
            </div>
          </li>)}
        </ul>}
      </div>
    </Card>
  </div>
}
