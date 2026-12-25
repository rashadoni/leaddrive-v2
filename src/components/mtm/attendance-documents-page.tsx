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
import { CertificateDone, CertificateList, CertificateMaker, useCertificates, type CertificateStart } from "@/components/mtm/attendance-certificates"
import { SentDocuments } from "@/components/mtm/attendance-document-list"
import { DOCUMENTS_API as BASE, Notice, Picture, documentProblemKey, type SavedTemplate } from "@/components/mtm/attendance-document-parts"
import { EMPLOYEE_TEMPLATE_KEYS } from "@/lib/mtm/employee-templates"
import type { CertificateRow } from "@/lib/mtm/certificates-store"
import type { DocumentShelf, EmployeeDocumentBatch, EmployeeDocumentRow } from "@/lib/mtm/employee-documents"

type Sent = { documents: EmployeeDocumentRow[]; batches: EmployeeDocumentBatch[]; readyOrders: SendOrder[]; more: boolean }
type Choices = { people: SendPerson[]; savedTemplates: SavedTemplate[] }

/** A link from another page names the paper and the person: an explanation not accepted leads to a reprimand of that day. */
function startOfAddress(): SendStart | null {
  const query = new URLSearchParams(window.location.search), key = EMPLOYEE_TEMPLATE_KEYS.find(one => one === query.get("template")), person = query.get("person"), day = (name: string) => { const value = query.get(name); return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null }
  if (!key) return null
  const fields = Object.fromEntries(["happenedOn", "explainedOn"].flatMap(name => { const value = day(name); return value ? [[name, value]] : [] }))
  return { doc: `template:${key}`, ...(person ? { personIds: [person] } : {}), ...(Object.keys(fields).length ? { fields } : {}) }
}

export function MtmAttendanceDocumentsPage() {
  const t = useTranslations("personnelDocuments")
  const [sent, setSent] = useState<Sent | null>(null), [choices, setChoices] = useState<Choices | null>(null)
  const [error, setError] = useState<string | null>(null), [done, setDone] = useState<string | null>(null)
  const [open, setOpen] = useState<{ start: SendStart; key: number } | "template" | null>(null), [shelf, setShelf] = useState<{ name: DocumentShelf; at: number } | null>(null)
  const certificates = useCertificates(), [making, setMaking] = useState<{ start: CertificateStart; key: number } | null>(null), [made, setMade] = useState<CertificateRow | null>(null)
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
  const start = (next: SendStart) => { setDone(null); setMade(null); setMaking(null); setOpen({ start: next, key: Date.now() }); toTop() }
  const make = (next: CertificateStart) => { setDone(null); setMade(null); setOpen(null); setMaking({ start: next, key: Date.now() }); toTop() }
  const ready = sent !== null && choices !== null, named = useRef(false)
  useEffect(() => {
    if (!ready || named.current) return
    named.current = true
    const asked = startOfAddress()
    if (!asked) return
    setOpen({ start: asked, key: Date.now() }); window.history.replaceState(null, "", window.location.pathname)
  }, [ready])

  // Somebody who waits for a certificate stands above the wall; what was given before — at the end of the page.
  const asking = Boolean(certificates.page?.waiting.length)
  const certificatesBlock = certificates.page && (asking || certificates.page.done.length) ? <section className="rounded-3xl border bg-card p-4 sm:p-6" data-testid="documents-certificates"><h2 className="mb-2 text-xl font-bold">{t(asking ? "certificatesAsked" : "certificatesTitle")}</h2>
    <CertificateList page={certificates.page} onMake={row => make({ kind: row.kind, ask: row })} onChanged={() => void certificates.load()} /></section> : null

  return <div className="space-y-5" data-testid="documents-page" ref={top}>
    <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("pageTitle")}</h1>
    {error ? <Notice tone="error" testId="documents-page-error">{error}</Notice> : null}
    {done ? <div role="status" className="flex items-center gap-4 rounded-3xl border bg-card p-4" data-testid="documents-page-notice"><Picture name="signed" /><p className="min-w-0 flex-1 font-semibold leading-snug">{done}</p>
      <button type="button" aria-label={t("closeNotice")} className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-muted" onClick={() => setDone(null)}><X className="h-5 w-5" aria-hidden="true" /></button></div> : null}
    {made ? <CertificateDone row={made} onClose={<button type="button" aria-label={t("closeNotice")} className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-muted" onClick={() => setMade(null)}><X className="h-5 w-5" aria-hidden="true" /></button>} /> : null}
    {!sent || !choices ? (error ? null : <p className="text-sm text-muted-foreground">{t("loading")}</p>) : <>
      {asking && !making ? certificatesBlock : null}
      {making && certificates.page ? <CertificateMaker key={making.key} start={making.start} people={choices.people} page={certificates.page} onClose={() => setMaking(null)} onDone={row => { setMaking(null); setMade(row); void certificates.load(); toTop() }} />
        : open === "template" ? <DocumentTemplateAdd onClose={() => setOpen(null)} onAdded={() => { setOpen(null); setDone(t("templateAdded")); void load() }} />
        : open ? <DocumentSend key={open.key} start={open.start} people={choices.people} orders={sent.readyOrders} savedTemplates={choices.savedTemplates} onClose={() => setOpen(null)}
          onTemplateRemoved={() => { setOpen(null); void load() }} onSent={text => { setOpen(null); setDone(text); setShelf({ name: "waiting", at: Date.now() }); void load(); toTop() }} />
        : <section className="rounded-3xl border bg-card p-4 sm:p-6"><h2 className="mb-4 text-xl font-bold">{t("whatTitle")}</h2>
          <DocumentWall orders={sent.readyOrders} savedTemplates={choices.savedTemplates} seesPay={certificates.page?.seesPay ?? false} onCertificate={certificates.page ? kind => make({ kind }) : undefined} onPick={doc => start({ doc })} onAdd={() => { setDone(null); setOpen("template") }} /></section>}
      <section className="rounded-3xl border bg-card p-4 sm:p-6"><h2 className="mb-4 text-xl font-bold">{t("sentTitle")}</h2>
        <SentDocuments documents={sent.documents} batches={sent.batches} savedTemplates={choices.savedTemplates} shelf={shelf} onChanged={() => void load()} onResend={start} onNotice={text => { setDone(text); toTop() }} />
        {sent.more ? <p className="mt-3 text-sm text-muted-foreground">{t("more")}</p> : null}</section>
      {asking ? null : certificatesBlock}</>}
  </div>
}
