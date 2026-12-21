"use client"

/**
 * Personnel → «Sənədlər», step 2b (src/lib/mtm/employee-document-batch-store.ts, employee-doc-templates-store.ts):
 *
 *   «Hamıya göndər» — one PDF, a copy of its own to each person chosen, signed by them alone; who cannot get it
 *     (no number and no e-mail, HR's own card) cannot be ticked, and the server refuses the whole sending anyway;
 *   a sending as one line: how many people, how many signed, a reminder to those who did not, the people inside;
 *   «Sizin şablonlar» — PDFs the company keeps to send again.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { ChevronDown, ChevronUp, FileText, Files, Send, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { HomePill } from "@/components/mtm/home-parts"
import { EmployeeDocumentList, FilePick, LinkAndMessage, Notice, STATUS_TONE, documentProblemKey, useDay } from "@/components/mtm/attendance-employee-documents"
import { EMPLOYEE_DOCUMENT_DEFAULT_DAYS, EMPLOYEE_DOCUMENT_TITLE_MAX, type EmployeeDocumentBatch, type EmployeeDocumentRow } from "@/lib/mtm/employee-documents"
import { EMPLOYEE_BATCH_MAX } from "@/lib/mtm/employee-templates"

const BASE = "/api/v1/mtm/attendance"
type Person = { id: string; name: string; position: string | null; team: string | null; reachable: boolean; own: boolean }
export type SavedTemplate = { id: string; title: string; pages: number; fileName: string; fileSize: number; createdAt: string; createdBy: string | null }
const INPUT = "min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm"

/** «Hamıya göndər»: what, to whom, how long the link lives. */
export function DocumentBatchSend({ onSent, onClose }: { onSent: (text: string) => void; onClose: () => void }) {
  const t = useTranslations("personnelDocuments")
  const [data, setData] = useState<{ people: Person[]; savedTemplates: SavedTemplate[] } | null>(null)
  const [what, setWhat] = useState("file"), [file, setFile] = useState<File | null>(null), [title, setTitle] = useState("")
  const [query, setQuery] = useState(""), [team, setTeam] = useState(""), [chosen, setChosen] = useState<Set<string>>(new Set())
  const [days, setDays] = useState<number>(EMPLOYEE_DOCUMENT_DEFAULT_DAYS), [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [unreached, setUnreached] = useState<Set<string>>(new Set())
  useEffect(() => {
    let live = true
    void fetch(`${BASE}/documents/batch`, { cache: "no-store" }).then(async response => {
      const body = await response.json().catch(() => null)
      if (!live) return
      if (!response.ok || body?.success !== true) { setError(t(documentProblemKey(body?.code))); return }
      setData(body.data)
      if (body.data.savedTemplates?.length) setWhat(`saved:${body.data.savedTemplates[0].id}`)
    }).catch(() => { if (live) setError(t("errors.failed")) })
    return () => { live = false }
  }, [t])
  const teams = useMemo(() => [...new Set((data?.people ?? []).map(person => person.team).filter((name): name is string => Boolean(name)))].sort(), [data])
  const shown = useMemo(() => {
    const words = query.trim().toLocaleLowerCase()
    return (data?.people ?? []).filter(person => (!team || person.team === team) && (!words || person.name.toLocaleLowerCase().includes(words)))
  }, [data, query, team])
  const pickable = (person: Person) => person.reachable && !person.own
  const allShown = shown.filter(pickable)
  const everyShownChosen = allShown.length > 0 && allShown.every(person => chosen.has(person.id))
  const toggle = (id: string) => setChosen(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const toggleShown = () => setChosen(current => {
    const next = new Set(current)
    for (const person of allShown) { if (everyShownChosen) next.delete(person.id); else next.add(person.id) }
    return next
  })
  const send = async () => {
    setError(null); setUnreached(new Set())
    if (!chosen.size) { setError(t("errors.pickPeople")); return }
    if (chosen.size > EMPLOYEE_BATCH_MAX) { setError(t("errors.tooManyPeople", { max: EMPLOYEE_BATCH_MAX })); return }
    if (what === "file" && !file) { setError(t("errors.fileMissing")); return }
    const input = { agentIds: [...chosen], ...(what.startsWith("saved:") ? { savedTemplateId: what.slice(6) } : {}), ...(what === "file" && title.trim() ? { title: title.trim() } : {}),
      expiresInDays: days, ...(message.trim() ? { message: message.trim() } : {}) }
    setBusy(true)
    try {
      let init: RequestInit
      if (what === "file" && file) { const form = new FormData(); form.set("file", file); form.set("input", JSON.stringify(input)); init = { method: "POST", body: form } }
      else init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }
      const response = await fetch(`${BASE}/documents/batch`, init)
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.success !== true) {
        if (body?.code === "MTM_ATTENDANCE_DOCUMENT_NO_CONTACT" && Array.isArray(body?.detail?.agentIds)) setUnreached(new Set(body.detail.agentIds as string[]))
        setError(t(body?.code === "MTM_ATTENDANCE_DOCUMENT_NO_CONTACT" ? "errors.someUnreachable" : documentProblemKey(body?.code, body?.problem)))
        return
      }
      onSent(body.data.notDelivered ? t("batchSentSome", { total: body.data.total, missed: body.data.notDelivered }) : t("batchSent", { total: body.data.total }))
    } catch { setError(t("errors.failed")) }
    finally { setBusy(false) }
  }
  const option = (value: string, label: string, detail: string) => <label key={value} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${what === value ? "border-primary" : ""}`}>
    <input type="radio" name="batch-what" className="mt-1" checked={what === value} disabled={busy} onChange={() => setWhat(value)} data-testid={`batch-what-${value.replace(":", "-")}`} />
    <span><span className="block font-medium">{label}</span><span className="block text-sm text-muted-foreground">{detail}</span></span>
  </label>

  return <section className="space-y-5 rounded-xl border bg-card p-5" data-testid="batch-send">
    <div><h3 className="text-base font-semibold">{t("batchTitle")}</h3><p className="text-sm text-muted-foreground">{t("batchSubtitle")}</p></div>
    {!data ? (error ? <Notice tone="error" testId="batch-error">{error}</Notice> : <p className="text-sm text-muted-foreground">{t("loading")}</p>) : <>
      <fieldset className="space-y-2"><legend className="mb-1 text-sm font-semibold">{t("whatTitle")}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {data.savedTemplates.map(one => option(`saved:${one.id}`, one.title, t("savedDetail", { pages: one.pages })))}
          {option("file", t("ownFile"), t("ownFileDetail"))}
        </div>
        {what === "file" ? <div className="grid gap-3 pl-1 sm:grid-cols-2">
          <div className="space-y-1.5 text-sm"><span className="block font-medium">{t("chooseFile")}</span>
            <FilePick accept="application/pdf,.pdf" file={file} disabled={busy} testId="batch-file" onPick={setFile} /></div>
          <label className="space-y-1.5 text-sm"><span className="font-medium">{t("docTitle")}</span>
            <Input className="min-h-11" maxLength={EMPLOYEE_DOCUMENT_TITLE_MAX} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} data-testid="batch-title" /></label>
        </div> : null}
      </fieldset>
      <fieldset className="space-y-3"><legend className="mb-1 text-sm font-semibold">{t("batchWho")}</legend>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <Input className="min-h-11" placeholder={t("searchEmployee")} value={query} onChange={event => setQuery(event.target.value)} data-testid="batch-search" />
          {teams.length ? <select className={INPUT} value={team} onChange={event => setTeam(event.target.value)} data-testid="batch-team">
            <option value="">{t("allTeams")}</option>{teams.map(name => <option key={name} value={name}>{name}</option>)}</select> : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={everyShownChosen} disabled={busy || !allShown.length} onChange={toggleShown} data-testid="batch-all" />{t("chooseAllShown", { count: allShown.length })}</label>
          <span className="text-sm text-muted-foreground" data-testid="batch-count">{t("chosenCount", { count: chosen.size })}</span>
        </div>
        <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border px-3" data-testid="batch-people">
          {shown.map(person => <li key={person.id} className="flex min-h-11 items-center gap-3 py-2" data-testid="batch-person">
            <input type="checkbox" checked={chosen.has(person.id)} disabled={busy || !pickable(person)} onChange={() => toggle(person.id)} aria-label={person.name} data-testid={`batch-person-${person.id}`} />
            <span className="min-w-0 flex-1"><span className="block truncate font-medium">{person.name}</span><span className="block truncate text-sm text-muted-foreground">{[person.position, person.team].filter(Boolean).join(" · ")}</span></span>
            {person.own ? <span className="text-xs text-muted-foreground">{t("ownCardShort")}</span>
              : !person.reachable || unreached.has(person.id) ? <span className="text-xs text-destructive">{t("noContactShort")}</span> : null}
          </li>)}
          {shown.length === 0 ? <li className="py-3 text-sm text-muted-foreground">{t("noPeople")}</li> : null}
        </ul>
        <p className="text-xs text-muted-foreground">{t("batchHow")}</p>
      </fieldset>
      <LinkAndMessage days={days} message={message} disabled={busy} onDays={setDays} onMessage={setMessage} />
      {error ? <Notice tone="error" testId="batch-error">{error}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="min-h-11 rounded-full px-6" data-testid="batch-submit" disabled={busy} onClick={() => void send()}><Send className="mr-2 h-4 w-4" aria-hidden="true" />{busy ? t("sending") : t("batchSend", { count: chosen.size })}</Button>
        <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} onClick={onClose}>{t("cancel")}</Button>
      </div>
    </>}
  </section>
}

/** Sendings to everybody, one line each: how many signed, a reminder to the rest, the people inside. */
export function DocumentBatchList({ batches, onChanged }: { batches: EmployeeDocumentBatch[]; onChanged: () => void }) {
  const t = useTranslations("personnelDocuments"), when = useDay()
  const [open, setOpen] = useState<string | null>(null), [copies, setCopies] = useState<EmployeeDocumentRow[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null), [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null)
  const loadCopies = useCallback(async (id: string) => {
    setCopies(null)
    const response = await fetch(`${BASE}/documents/batch/${encodeURIComponent(id)}`, { cache: "no-store" }).catch(() => null)
    const body = await response?.json().catch(() => null)
    setCopies(response?.ok && body?.success ? body.data.copies : [])
  }, [])
  const toggle = (id: string) => { if (open === id) { setOpen(null); return } setOpen(id); void loadCopies(id) }
  const act = async (batch: EmployeeDocumentBatch, kind: "remind" | "recall") => {
    if (kind === "recall" && !window.confirm(t("batchRecallConfirm", { title: batch.title, count: batch.waiting }))) return
    setBusy(`${kind}:${batch.id}`); setNotice(null)
    try {
      const response = await fetch(`${BASE}/documents/batch/${encodeURIComponent(batch.id)}/${kind}`, { method: "POST" })
      const body = await response.json().catch(() => null)
      if (!response.ok) { setNotice({ tone: "error", text: t(documentProblemKey(body?.code)) }); return }
      setNotice({ tone: "ok", text: kind === "remind" ? t("batchReminded", { count: body.data.reminded }) : t("batchRecalled", { count: body.data.recalled }) })
      onChanged()
      if (open === batch.id) void loadCopies(batch.id)
    } catch { setNotice({ tone: "error", text: t("errors.failed") }) }
    finally { setBusy(null) }
  }
  if (!batches.length) return null
  return <div className="space-y-3" data-testid="batch-list">
    {notice ? <Notice tone={notice.tone} testId="batch-notice">{notice.text}</Notice> : null}
    <ul className="divide-y">
      {batches.map(batch => <li key={batch.id} className="py-3" data-testid="batch-row">
        <div className="flex flex-wrap items-center gap-3">
          <Files className="hidden h-5 w-5 shrink-0 text-muted-foreground sm:block" aria-hidden="true" />
          <div className="min-w-0 flex-[1_1_16rem]">
            <p className="font-medium leading-snug">{batch.title}</p>
            <p className="text-sm text-muted-foreground">{batch.sentAt ? `${when.time(batch.sentAt)} · ` : ""}{t("eachCopy")} · {t("people", { count: batch.total })}</p>
          </div>
          <div className="flex min-w-[9rem] items-center gap-2" data-testid="batch-progress">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden="true"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${batch.total ? Math.round((batch.signed / batch.total) * 100) : 0}%` }} /></div>
            <span className="text-sm font-semibold tabular-nums">{batch.signed} / {batch.total}</span>
          </div>
          <HomePill tone={STATUS_TONE[batch.status]}>{t(`status.${batch.status}`)}</HomePill>
          <div className="flex flex-wrap gap-2">
            {batch.waiting ? <Button type="button" size="sm" variant="outline" className="min-h-9 rounded-full" data-testid="batch-remind" disabled={busy !== null} onClick={() => void act(batch, "remind")}>{t("batchRemind", { count: batch.waiting })}</Button> : null}
            {batch.waiting ? <Button type="button" size="sm" variant="ghost" className="min-h-9 rounded-full" data-testid="batch-recall" disabled={busy !== null} onClick={() => void act(batch, "recall")}>{t("batchRecall")}</Button> : null}
            <Button type="button" size="sm" variant="ghost" className="min-h-9 rounded-full" data-testid="batch-open" aria-expanded={open === batch.id} onClick={() => toggle(batch.id)}>
              <Users className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("batchPeople")}{open === batch.id ? <ChevronUp className="ml-1 h-4 w-4" aria-hidden="true" /> : <ChevronDown className="ml-1 h-4 w-4" aria-hidden="true" />}</Button>
          </div>
        </div>
        {open === batch.id ? <div className="mt-2 rounded-lg border px-3" data-testid="batch-copies">
          {copies === null ? <p className="py-3 text-sm text-muted-foreground">{t("loading")}</p> : <EmployeeDocumentList rows={copies} showEmployee onChanged={() => { onChanged(); void loadCopies(batch.id) }} />}
        </div> : null}
      </li>)}
    </ul>
  </div>
}

/** «Sizin şablonlar»: the company's own PDFs kept to send again. */
export function SavedTemplatesCard() {
  const t = useTranslations("personnelDocuments"), when = useDay()
  const [rows, setRows] = useState<SavedTemplate[] | null>(null), [file, setFile] = useState<File | null>(null), [title, setTitle] = useState("")
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    const response = await fetch(`${BASE}/document-templates`, { cache: "no-store" }).catch(() => null)
    const body = await response?.json().catch(() => null)
    if (!response?.ok || body?.success !== true) { setError(t(documentProblemKey(body?.code))); setRows([]); return }
    setRows(body.data.templates)
  }, [t])
  useEffect(() => { void load() }, [load])
  const add = async () => {
    setError(null)
    if (!file) { setError(t("errors.fileMissing")); return }
    setBusy(true)
    try {
      const form = new FormData(); form.set("file", file); if (title.trim()) form.set("title", title.trim())
      const response = await fetch(`${BASE}/document-templates`, { method: "POST", body: form })
      const body = await response.json().catch(() => null)
      if (!response.ok) { setError(t(documentProblemKey(body?.code, body?.problem))); return }
      setFile(null); setTitle(""); await load()
    } catch { setError(t("errors.failed")) }
    finally { setBusy(false) }
  }
  const remove = async (row: SavedTemplate) => {
    if (!window.confirm(t("templateRemoveConfirm", { title: row.title }))) return
    const response = await fetch(`${BASE}/document-templates/${encodeURIComponent(row.id)}`, { method: "DELETE" }).catch(() => null)
    if (!response?.ok) { const body = await response?.json().catch(() => null); setError(t(documentProblemKey(body?.code))); return }
    await load()
  }
  return <section className="rounded-xl border bg-card p-5" data-testid="saved-templates">
    <h2 className="mb-1 flex items-center gap-2 text-base font-semibold"><FileText className="h-5 w-5 text-muted-foreground" aria-hidden="true" />{t("savedTitle")}</h2>
    <p className="mb-3 text-sm text-muted-foreground">{t("savedSubtitle")}</p>
    <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <div className="min-w-0 space-y-1.5 text-sm"><span className="block font-medium">{t("chooseFile")}</span>
        <FilePick accept="application/pdf,.pdf" file={file} disabled={busy} testId="template-file" onPick={setFile} /></div>
      <label className="space-y-1.5 text-sm"><span className="font-medium">{t("templateName")}</span>
        <Input className="min-h-11" maxLength={EMPLOYEE_DOCUMENT_TITLE_MAX} placeholder={t("templateNamePlaceholder")} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} data-testid="template-name" /></label>
      <Button type="button" variant="outline" className="min-h-11 rounded-full" data-testid="template-add" disabled={busy} onClick={() => void add()}>{t(busy ? "adding" : "templateAdd")}</Button>
    </div>
    {error ? <div className="mt-3"><Notice tone="error" testId="template-error">{error}</Notice></div> : null}
    {rows === null ? <p className="mt-3 text-sm text-muted-foreground">{t("loading")}</p> : rows.length === 0 ? <p className="mt-3 text-sm text-muted-foreground" data-testid="templates-empty">{t("noSavedTemplates")}</p> : <ul className="mt-2 divide-y">
      {rows.map(row => <li key={row.id} className="flex flex-wrap items-center gap-3 py-3" data-testid="template-row">
        <div className="min-w-0 flex-[1_1_16rem]"><p className="font-medium leading-snug">{row.title}</p>
          <p className="text-sm text-muted-foreground">{t("savedDetail", { pages: row.pages })} · {t("uploadedOn", { date: when.day(row.createdAt) })}{row.createdBy ? ` · ${row.createdBy}` : ""}</p></div>
        <div className="flex gap-2">
          <Button asChild size="sm" variant="ghost" className="min-h-9 rounded-full"><a href={`${BASE}/document-templates/${encodeURIComponent(row.id)}`} target="_blank" rel="noreferrer" data-testid="template-open">{t("open")}</a></Button>
          <Button type="button" size="sm" variant="ghost" className="min-h-9 rounded-full text-destructive" data-testid="template-remove" onClick={() => void remove(row)}>{t("remove")}</Button>
        </div>
      </li>)}
    </ul>}
  </section>
}
