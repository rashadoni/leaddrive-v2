"use client"

/**
 * Personnel → «Sənədlər» (owner 2026-12-22: «интуитивно понятно с виджетами, иконками»; mock
 * docs/mockups/personnel-documents — «Давай»): one question, «Nə göndərək?», as a wall of tiles; the paper picked opens
 * in its place as three short steps (attendance-document-send.tsx); below, everything sent (attendance-document-list.tsx).
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { X } from "lucide-react"
import { DocumentSend, DocumentTemplateAdd, DocumentWall, type SendOrder, type SendPerson, type SendStart } from "@/components/mtm/attendance-document-send"
import { SentDocuments } from "@/components/mtm/attendance-document-list"
import { DOCUMENTS_API as BASE, Notice, Picture, documentProblemKey, type SavedTemplate } from "@/components/mtm/attendance-document-parts"
import type { DocumentShelf, EmployeeDocumentBatch, EmployeeDocumentRow } from "@/lib/mtm/employee-documents"

type Sent = { documents: EmployeeDocumentRow[]; batches: EmployeeDocumentBatch[]; readyOrders: SendOrder[]; more: boolean }
type Choices = { people: SendPerson[]; savedTemplates: SavedTemplate[] }

export function MtmAttendanceDocumentsPage() {
  const t = useTranslations("personnelDocuments")
  const [sent, setSent] = useState<Sent | null>(null), [choices, setChoices] = useState<Choices | null>(null)
  const [error, setError] = useState<string | null>(null), [done, setDone] = useState<string | null>(null)
  const [open, setOpen] = useState<{ start: SendStart; key: number } | "template" | null>(null), [shelf, setShelf] = useState<{ name: DocumentShelf; at: number } | null>(null)
  const top = useRef<HTMLDivElement>(null)
  const load = useCallback(async () => {
    try {
      const [list, offer] = await Promise.all([`${BASE}/documents`, `${BASE}/documents/batch`].map(async url => { const response = await fetch(url, { cache: "no-store" }); return { status: response.status, body: await response.json().catch(() => null) } }))
      const refused = [list, offer].find(one => one.status >= 400 || one.body?.success !== true)
      if (refused) { setError(refused.status === 403 ? t("managersOnly") : t(documentProblemKey(refused.body?.code))); return }
      setSent(list.body.data); setChoices(offer.body.data); setError(null)
    } catch { setError(t("errors.failed")) }
  }, [t])
  useEffect(() => { void load() }, [load])
  const toTop = () => window.setTimeout(() => top.current?.scrollIntoView?.({ block: "start", behavior: "smooth" }), 40)
  const start = (next: SendStart) => { setDone(null); setOpen({ start: next, key: Date.now() }); toTop() }

  return <div className="space-y-5" data-testid="documents-page" ref={top}>
    <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("pageTitle")}</h1>
    {error ? <Notice tone="error" testId="documents-page-error">{error}</Notice> : null}
    {done ? <div role="status" className="flex items-center gap-4 rounded-3xl border bg-card p-4" data-testid="documents-page-notice"><Picture name="signed" /><p className="min-w-0 flex-1 font-semibold leading-snug">{done}</p>
      <button type="button" aria-label={t("closeNotice")} className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-muted" onClick={() => setDone(null)}><X className="h-5 w-5" aria-hidden="true" /></button></div> : null}
    {!sent || !choices ? (error ? null : <p className="text-sm text-muted-foreground">{t("loading")}</p>) : <>
      {open === "template" ? <DocumentTemplateAdd onClose={() => setOpen(null)} onAdded={() => { setOpen(null); setDone(t("templateAdded")); void load() }} />
        : open ? <DocumentSend key={open.key} start={open.start} people={choices.people} orders={sent.readyOrders} savedTemplates={choices.savedTemplates} onClose={() => setOpen(null)}
          onTemplateRemoved={() => { setOpen(null); void load() }} onSent={text => { setOpen(null); setDone(text); setShelf({ name: "waiting", at: Date.now() }); void load(); toTop() }} />
        : <section className="rounded-3xl border bg-card p-4 sm:p-6"><h2 className="mb-4 text-xl font-bold">{t("whatTitle")}</h2>
          <DocumentWall orders={sent.readyOrders} savedTemplates={choices.savedTemplates} onPick={doc => start({ doc })} onAdd={() => { setDone(null); setOpen("template") }} /></section>}
      <section className="rounded-3xl border bg-card p-4 sm:p-6"><h2 className="mb-4 text-xl font-bold">{t("sentTitle")}</h2>
        <SentDocuments documents={sent.documents} batches={sent.batches} savedTemplates={choices.savedTemplates} shelf={shelf} onChanged={() => void load()} onResend={start} onNotice={text => { setDone(text); toTop() }} />
        {sent.more ? <p className="mt-3 text-sm text-muted-foreground">{t("more")}</p> : null}</section></>}
  </div>
}
