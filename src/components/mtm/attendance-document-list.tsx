"use client"

/**
 * Personnel → «Göndərilənlər»: every paper sent for signature as one line — its picture, the faces in the order they
 * sign with where each stands, one sentence and one thing to do; the rest is under «Daha çox». Four shelves with their
 * numbers: waiting, needs your help, signed, archive (documentShelf). A sending to many people is one line too, its
 * people open under it. Mock docs/mockups/personnel-documents (owner 2026-12-22 — «Давай»).
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { FileText, RotateCcw, Send, Undo2, Users } from "lucide-react"
import { MoreMenu, type MoreMenuItem } from "@/app/(dashboard)/mtm/settings/more-menu"
import { Button } from "@/components/ui/button"
import { Chain, DOCUMENTS_API as BASE, Notice, Picture, documentProblemKey, firstName, useDay, type DocumentPicture, type SavedTemplate } from "@/components/mtm/attendance-document-parts"
import type { DocumentId, SendStart } from "@/components/mtm/attendance-document-send"
import { cn } from "@/lib/utils"
import {
  DOCUMENT_SHELVES, currentSigner, documentFaces, documentReplaced, documentShelf, type DocumentShelf, type EmployeeDocumentBatch, type EmployeeDocumentRow,
} from "@/lib/mtm/employee-documents"

type Line = { id: string; at: string; shelf: DocumentShelf; row: EmployeeDocumentRow } | { id: string; at: string; shelf: DocumentShelf; batch: EmployeeDocumentBatch }
const SHELF_PICTURE: Record<DocumentShelf, DocumentPicture> = { waiting: "waiting", help: "help", signed: "signed", archive: "archive" }
const SHELF_WORDS: Record<DocumentShelf, string> = { waiting: "text-orange-700 dark:text-orange-300", help: "text-rose-700 dark:text-rose-400", signed: "text-emerald-700 dark:text-emerald-400", archive: "text-muted-foreground" }
const LINES_SHOWN = 15
const DAY = 86_400_000

const pictureOf = (row: EmployeeDocumentRow): DocumentPicture => row.source === "leave_order" ? "leave" : row.source === "change" || row.source === "instruction" || row.source === "exit" ? row.source : row.templateKey ?? "template"
/** Papers that are sent again from where they are written: a change from the person's «Maaş və keçirilmə», a job description from «Vəzifələr», the act of issued things from «Əmlak». */
const homeOf = (row: EmployeeDocumentRow) => row.source === "change" ? `/mtm/attendance/people/${encodeURIComponent(row.employee.id)}?tab=pay` : row.source === "exit" ? `/mtm/attendance/people/${encodeURIComponent(row.employee.id)}?tab=exit` : row.source === "instruction" ? "/mtm/attendance/positions" : row.templateKey === "property" ? `/mtm/attendance/people/${encodeURIComponent(row.employee.id)}?tab=property` : null

export function documentLines(documents: readonly EmployeeDocumentRow[], batches: readonly EmployeeDocumentBatch[], now: Date): Line[] {
  return [
    ...documents.map((row): Line => ({ id: row.id, at: row.sentAt ?? "", row, shelf: documentShelf({ status: row.status, sentAt: row.sentAt, undelivered: row.signers.some(signer => signer.notDelivered), replaced: documentReplaced(row, documents) }, now) })),
    ...batches.map((batch): Line => ({ id: `batch:${batch.id}`, at: batch.sentAt ?? "", batch, shelf: documentShelf({ status: batch.status, sentAt: batch.sentAt, undelivered: batch.undelivered > 0, declined: batch.declined > 0 }, now) })),
  ].sort((a, b) => b.at.localeCompare(a.at))
}

export function SentDocuments({ documents, batches = [], savedTemplates, onCard = false, shelf: wanted, onChanged, onResend, onNotice }: {
  documents: EmployeeDocumentRow[]
  batches?: EmployeeDocumentBatch[]
  savedTemplates: SavedTemplate[]
  /** One person's list: their name is not repeated, and a few papers need no shelves. */
  onCard?: boolean
  /** The shelf to open: after a sending the page goes back to «İmza gözləyir». */
  shelf?: { name: DocumentShelf; at: number } | null
  onChanged: () => void
  onResend?: (start: SendStart) => void
  onNotice?: (text: string) => void
}) {
  const t = useTranslations("personnelDocuments")
  const lines = useMemo(() => documentLines(documents, batches, new Date()), [documents, batches])
  const count = (name: DocumentShelf) => lines.filter(line => line.shelf === name).length
  const [picked, setPicked] = useState<DocumentShelf | null>(null), [all, setAll] = useState(false)
  useEffect(() => { if (wanted) { setPicked(wanted.name); setAll(false) } }, [wanted])
  const shelved = !onCard || lines.length > 5
  const shelf = picked ?? (count("waiting") || !count("help") ? "waiting" : "help")
  const mine = shelved ? lines.filter(line => line.shelf === shelf) : lines
  return <div className="@container space-y-4" data-testid="sent-documents">
    {shelved ? <div className="grid grid-cols-2 gap-2.5 @[48rem]:grid-cols-4" role="group" aria-label={t("sentTitle")}>{DOCUMENT_SHELVES.map(name => <button key={name} type="button" aria-pressed={shelf === name} data-testid={`documents-shelf-${name}`} onClick={() => { setPicked(name); setAll(false) }}
      className={cn("flex min-h-[4.75rem] items-center gap-3 rounded-2xl border-2 p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:flex-col max-sm:items-start max-sm:gap-2", shelf === name ? "border-orange-600 bg-card" : "border-transparent bg-muted/60 hover:border-border")}>
      <Picture name={SHELF_PICTURE[name]} className="h-11 w-11" /><span className="min-w-0"><span className="block text-2xl font-bold leading-none tabular-nums">{count(name)}</span><span className="mt-1 block text-sm leading-snug text-muted-foreground">{t(`shelves.${name}`)}</span></span></button>)}</div> : null}
    {mine.length === 0 ? <p className="py-6 text-center text-muted-foreground" data-testid="documents-empty">{t(lines.length === 0 ? (onCard ? "noDocuments" : "noDocumentsAll") : `emptyShelf.${shelf}`)}</p>
      : <ul className="m-0 list-none divide-y p-0">{(all ? mine : mine.slice(0, LINES_SHOWN)).map(line => "row" in line
        ? <DocumentLine key={line.id} row={line.row} shelf={line.shelf} savedTemplates={savedTemplates} onCard={onCard} onChanged={onChanged} onResend={onResend} onNotice={onNotice} />
        : <BatchLine key={line.id} batch={line.batch} shelf={line.shelf} savedTemplates={savedTemplates} onChanged={onChanged} onResend={onResend} onNotice={onNotice} />)}</ul>}
    {!all && mine.length > LINES_SHOWN ? <Button type="button" variant="outline" className="min-h-11 rounded-full" onClick={() => setAll(true)}>{t("showMore", { count: mine.length - LINES_SHOWN })}</Button> : null}
  </div>
}

const LINE = "grid items-center gap-x-4 gap-y-3 py-4 @[56rem]:grid-cols-[minmax(0,1fr)_minmax(0,0.95fr)_minmax(0,1.25fr)]"
type Tell = { tone: "ok" | "error"; text: string } | null

/** What a press on a line does; the answer is said on the line itself, or by the page. */
function useAction(url: string, onChanged: () => void, onNotice?: (text: string) => void) {
  const t = useTranslations("personnelDocuments"), [busy, setBusy] = useState(false), [tell, setTell] = useState<Tell>(null)
  const act = useCallback(async (kind: "remind" | "recall", said: (data: Record<string, number>) => string, body?: unknown) => {
    setBusy(true); setTell(null)
    try {
      const response = await fetch(`${url}/${kind}`, { method: "POST", ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) })
      const answer = await response.json().catch(() => null)
      if (!response.ok) { setTell({ tone: "error", text: t(documentProblemKey(answer?.code)) }); return }
      // A paper taken back leaves its shelf with its line: the page keeps the words.
      if (kind === "recall" && onNotice) onNotice(said(answer?.data ?? {})); else setTell({ tone: "ok", text: said(answer?.data ?? {}) })
      onChanged()
    } catch { setTell({ tone: "error", text: t("errors.failed") }) }
    finally { setBusy(false) }
  }, [onChanged, onNotice, t, url])
  return { busy, tell, act }
}

/** The same paper again: an order from its own leave, a template by its kind, a file from the kept one of that name. */
const again = (row: Pick<EmployeeDocumentRow, "source" | "templateKey" | "title">, savedTemplates: SavedTemplate[], personIds: string[]): SendStart => {
  const kept = savedTemplates.find(one => one.title === row.title)
  const doc: DocumentId = row.source === "leave_order" ? "leave" : row.templateKey && row.templateKey !== "property" ? `template:${row.templateKey}` : kept ? `saved:${kept.id}` : "pdf"
  return { doc, personIds, ...(doc === "pdf" ? { title: row.title } : {}) }
}

function DocumentLine({ row, shelf, savedTemplates, onCard, inside = false, onChanged, onResend, onNotice }: { row: EmployeeDocumentRow; shelf: DocumentShelf; savedTemplates: SavedTemplate[]; onCard: boolean; /** One person's copy under a sending to many. */ inside?: boolean; onChanged: () => void; onResend?: (start: SendStart) => void; onNotice?: (text: string) => void }) {
  const t = useTranslations("personnelDocuments"), when = useDay(), locale = useLocale()
  const { busy, tell, act } = useAction(`${BASE}/documents/${encodeURIComponent(row.id)}`, onChanged, onNotice)
  const turn = currentSigner(row), declined = row.signers.find(signer => signer.state === "declined"), silent = row.sentAt ? Math.floor((Date.now() - new Date(row.sentAt).getTime()) / DAY) : 0
  const say = row.status === "signed" ? t(row.signers.length > 1 ? "say.signedAll" : "say.signed", { date: when.day(row.signedAt ?? row.sentAt ?? "") })
    : declined ? (declined.declineReason ? t("say.declinedWhy", { name: declined.fullName, reason: declined.declineReason }) : t("say.declined", { name: declined.fullName }))
    : turn?.notDelivered ? t("say.notDelivered", { name: turn.fullName })
    : turn ? t(turn.openedAt ? "say.opened" : silent >= 1 ? "say.waitingDays" : "say.waiting", { name: firstName(turn.fullName), days: silent })
    : t(`status.${row.status}`)
  const pdf = `${BASE}/documents/${encodeURIComponent(row.id)}/file`
  const remind = () => void act("remind", () => t("reminded"), { signerId: turn?.id })
  const recall = () => { if (window.confirm(t("recallConfirm", { title: row.title }))) void act("recall", () => t("recalled")) }
  const home = row.manageable && !inside ? homeOf(row) : null
  const resend = row.manageable && onResend && !inside && !home ? () => onResend(again(row, savedTemplates, [row.employee.id])) : null
  const wrongContact = shelf === "help" && turn?.notDelivered && turn.employee
  const items: MoreMenuItem[] = [
    ...(row.payHidden ? [] : [{ key: "pdf", label: t("preview"), icon: <FileText className="h-4 w-4" />, onSelect: () => { window.open(pdf, "_blank", "noopener") }, testId: "document-menu-pdf" }]),
    ...(resend && row.status !== "waiting" ? [{ key: "again", label: t("sendAgain"), icon: <RotateCcw className="h-4 w-4" />, onSelect: resend, testId: "document-again" }] : []),
    ...(row.manageable && row.status === "waiting" ? [{ key: "recall", label: t("recall"), icon: <Undo2 className="h-4 w-4" />, onSelect: recall, disabled: busy, danger: true, testId: "document-recall" }] : []),
  ]
  // It names a salary, and this reader does not see salaries: the paper stays in the list, its text does not open.
  const look = row.payHidden ? <span className="text-sm text-muted-foreground" data-testid="document-pay-hidden">{t("payHidden")}</span> : <Button asChild variant="outline" className="min-h-11 rounded-full"><a href={pdf} target="_blank" rel="noreferrer" data-testid="document-pdf">{t("look")}</a></Button>
  return <li className={LINE} data-testid="document-row" data-shelf={shelf} lang={locale}>
    <div className="flex min-w-0 items-center gap-3.5">{inside ? null : <Picture name={pictureOf(row)} />}<div className="min-w-0"><p className="break-words font-semibold leading-snug">{inside ? row.employee.name : row.title}</p>
      <p className="text-sm text-muted-foreground">{[onCard || inside ? null : row.employee.name, row.sentAt ? when.day(row.sentAt) : null, row.batchId && onCard ? t("eachCopy") : null].filter(Boolean).join(" · ")}</p></div></div>
    <div className="min-w-0 space-y-2"><Chain faces={documentFaces(row)} each={false} /><p className={cn("break-words text-sm font-semibold leading-snug", SHELF_WORDS[shelf])} data-testid="document-say">{say}</p></div>
    <div className="flex flex-wrap items-center gap-2 @[56rem]:justify-end">
      {wrongContact ? <Button asChild variant="outline" className="min-h-11 rounded-full"><Link href={`/mtm/attendance/people/${encodeURIComponent(row.employee.id)}?tab=main`} prefetch={false} data-testid="document-fix-contact">{t("fixNumber")}</Link></Button> : null}
      {row.manageable && turn ? <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} data-testid="document-remind" onClick={remind}>{t(wrongContact ? "sendLinkAgain" : "remind")}</Button>
        : shelf === "help" && resend ? <Button type="button" variant="outline" className="min-h-11 rounded-full" data-testid="document-resend" onClick={resend}>{t("sendAgain")}</Button>
        : shelf === "help" && home ? <Button asChild variant="outline" className="min-h-11 rounded-full"><Link href={home} prefetch={false} data-testid="document-home">{t("sendAgain")}</Link></Button> : look}
      {items.length > 1 || (row.manageable && turn) ? <MoreMenu items={items} testId="document-more" className="[&>button]:min-h-11 [&>button]:px-4 max-sm:[&>span]:left-0 max-sm:[&>span]:right-auto" /> : null}
    </div>
    {tell ? <div className="@[56rem]:col-span-3"><Notice tone={tell.tone} testId="document-tell">{tell.text}</Notice></div> : null}
  </li>
}

function BatchLine({ batch, shelf, savedTemplates, onChanged, onResend, onNotice }: { batch: EmployeeDocumentBatch; shelf: DocumentShelf; savedTemplates: SavedTemplate[]; onChanged: () => void; onResend?: (start: SendStart) => void; onNotice?: (text: string) => void }) {
  const t = useTranslations("personnelDocuments"), when = useDay()
  const url = `${BASE}/documents/batch/${encodeURIComponent(batch.id)}`
  const [open, setOpen] = useState(false), [copies, setCopies] = useState<EmployeeDocumentRow[] | null>(null)
  const loadCopies = useCallback(async () => {
    const response = await fetch(url, { cache: "no-store" }).catch(() => null), body = await response?.json().catch(() => null)
    setCopies(response?.ok && body?.success ? body.data.copies : [])
  }, [url])
  const changed = useCallback(() => { onChanged(); if (open) void loadCopies() }, [loadCopies, onChanged, open])
  const { busy, tell, act } = useAction(url, changed, onNotice)
  const toggle = () => { if (!open) void loadCopies(); setOpen(!open) }
  const left = batch.people.filter(one => one.state !== "signed" && (shelf !== "help" || one.state === "problem")).map(one => firstName(one.name))
  const names = left.length > 3 ? t("namesMore", { names: left.slice(0, 3).join(", "), count: (shelf === "help" ? left.length : batch.total - batch.signed) - 3 }) : left.join(", ")
  const say = batch.status === "signed" ? t("say.signedEveryone", { date: when.day(batch.signedAt ?? batch.sentAt ?? "") })
    : shelf === "help" ? t(batch.undelivered ? "say.batchUndelivered" : batch.declined ? "say.batchDeclined" : "say.batchExpired", { names })
    : shelf === "archive" ? t(`status.${batch.status}`) : t("say.batchWaiting", { signed: batch.signed, total: batch.total, names })
  const recall = () => { if (window.confirm(t("batchRecallConfirm", { title: batch.title, count: batch.waiting }))) void act("recall", data => t("batchRecalled", { count: data.recalled ?? 0 })) }
  const items: MoreMenuItem[] = [
    { key: "people", label: t(open ? "hidePeople" : "showPeople"), icon: <Users className="h-4 w-4" />, onSelect: toggle, testId: "batch-open" },
    ...(onResend && batch.source !== "instruction" ? [{ key: "again", label: t("sendAgain"), icon: <Send className="h-4 w-4" />, onSelect: () => onResend(again({ source: "file", templateKey: null, title: batch.title }, savedTemplates, batch.people.filter(one => one.state === "problem" || one.state === "ended").map(one => one.id))), testId: "batch-again" }] : []),
    ...(batch.waiting ? [{ key: "recall", label: t("batchRecall"), icon: <Undo2 className="h-4 w-4" />, onSelect: recall, disabled: busy, danger: true, testId: "batch-recall" }] : []),
  ]
  return <li className={LINE} data-testid="batch-row" data-shelf={shelf}>
    <div className="flex min-w-0 items-center gap-3.5"><Picture name={batch.source === "instruction" ? "instruction" : "template"} /><div className="min-w-0"><p className="break-words font-semibold leading-snug">{batch.title}</p><p className="text-sm text-muted-foreground">{t("people", { count: batch.total })}{batch.sentAt ? ` · ${when.day(batch.sentAt)}` : ""}</p></div></div>
    <div className="min-w-0 space-y-2"><Chain faces={batch.people.slice(0, 7)} each more={batch.total - Math.min(7, batch.people.length)} /><p className={cn("break-words text-sm font-semibold leading-snug", SHELF_WORDS[shelf])} data-testid="document-say">{say}</p></div>
    <div className="flex flex-wrap items-center gap-2 @[56rem]:justify-end">
      {batch.waiting && shelf !== "help" ? <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} data-testid="batch-remind" onClick={() => void act("remind", data => t("batchReminded", { count: data.reminded ?? 0 }))}>{t("remind")}</Button>
        : <Button type="button" variant="outline" className="min-h-11 rounded-full" aria-expanded={open} data-testid="batch-look" onClick={toggle}>{t(open ? "hidePeople" : "showPeople")}</Button>}
      <MoreMenu items={items} testId="batch-more" className="[&>button]:min-h-11 [&>button]:px-4 max-sm:[&>span]:left-0 max-sm:[&>span]:right-auto" />
    </div>
    {tell ? <div className="@[56rem]:col-span-3"><Notice tone={tell.tone} testId="document-tell">{tell.text}</Notice></div> : null}
    {open ? <div className="rounded-2xl border px-4 @[56rem]:col-span-3" data-testid="batch-copies">{copies === null ? <p className="py-4 text-sm text-muted-foreground">{t("loading")}</p>
      : <ul className="m-0 list-none divide-y p-0">{copies.map(copy => <DocumentLine key={copy.id} inside onCard={false} row={copy} savedTemplates={savedTemplates} onChanged={changed} onNotice={onNotice}
          shelf={documentShelf({ status: copy.status, sentAt: copy.sentAt, undelivered: copy.signers.some(signer => signer.notDelivered) }, new Date())} />)}</ul>}</div> : null}
  </li>
}
