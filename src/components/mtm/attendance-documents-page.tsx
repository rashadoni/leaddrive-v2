"use client"

/**
 * Personnel → «Sənədlər»: every document sent to employees for signature, four numbers above it, and
 * «Sənəd göndər» — pick the person, then the same send panel the card has (attendance-employee-documents.tsx);
 * «Hamıya göndər» — one PDF, a copy of its own to each person chosen; the company's own templates below
 * (attendance-documents-batch.tsx).
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { Files, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { EmployeeDocumentList, EmployeeDocumentSend, documentProblemKey } from "@/components/mtm/attendance-employee-documents"
import { DocumentBatchList, DocumentBatchSend, SavedTemplatesCard } from "@/components/mtm/attendance-documents-batch"
import type { EmployeeDocumentBatch, EmployeeDocumentCounts, EmployeeDocumentRow } from "@/lib/mtm/employee-documents"

const BASE = "/api/v1/mtm/attendance"
type Person = { id: string; name: string; position: string | null; status: string }

export function MtmAttendanceDocumentsPage() {
  const t = useTranslations("personnelDocuments")
  const [data, setData] = useState<{ documents: EmployeeDocumentRow[]; batches: EmployeeDocumentBatch[]; counts: EmployeeDocumentCounts; more: boolean } | null>(null)
  const [toAll, setToAll] = useState(false), [templatesVersion, setTemplatesVersion] = useState(0)
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null)
  const [picking, setPicking] = useState(false), [people, setPeople] = useState<Person[] | null>(null), [query, setQuery] = useState("")
  const [person, setPerson] = useState<Person | null>(null)
  const [choices, setChoices] = useState<Parameters<typeof EmployeeDocumentSend>[0]["choices"] | null>(null)
  const load = useCallback(async () => {
    try {
      const response = await fetch(`${BASE}/documents`, { cache: "no-store" })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.success !== true) { setError(response.status === 403 ? t("managersOnly") : t(documentProblemKey(body?.code))); return }
      setData(body.data); setError(null)
    } catch { setError(t("errors.failed")) }
  }, [t])
  useEffect(() => { void load() }, [load])

  const startPicking = async () => {
    setPicking(true); setToAll(false); setNotice(null)
    if (people) return
    const response = await fetch(`${BASE}/employees`, { cache: "no-store" }).catch(() => null)
    const body = await response?.json().catch(() => null)
    setPeople(Array.isArray(body?.data?.employees) ? (body.data.employees as Person[]).filter(one => one.status === "ACTIVE") : [])
  }
  const choose = async (one: Person) => {
    setPerson(one); setChoices(null)
    const response = await fetch(`${BASE}/employees/${encodeURIComponent(one.id)}/documents`, { cache: "no-store" }).catch(() => null)
    const body = await response?.json().catch(() => null)
    if (!response?.ok || body?.success !== true) { setError(t(documentProblemKey(body?.code))); setPerson(null); return }
    setChoices(body.data)
  }
  const found = useMemo(() => {
    const words = query.trim().toLocaleLowerCase()
    return (people ?? []).filter(one => !words || one.name.toLocaleLowerCase().includes(words)).slice(0, 12)
  }, [people, query])
  const close = () => { setPicking(false); setPerson(null); setChoices(null); setQuery("") }

  return <div className="space-y-6" data-testid="documents-page">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-2xl font-semibold">{t("pageTitle")}</h1><p className="text-sm text-muted-foreground">{t("pageSubtitle")}</p></div>
      {data && !picking && !toAll ? <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="min-h-11 rounded-full px-5" data-testid="documents-batch-open" onClick={() => { setToAll(true); setNotice(null) }}><Files className="mr-2 h-4 w-4" aria-hidden="true" />{t("batchButton")}</Button>
        <Button type="button" className="min-h-11 rounded-full px-6" data-testid="documents-send-open" onClick={() => void startPicking()}><Send className="mr-2 h-4 w-4" aria-hidden="true" />{t("sendButton")}</Button>
      </div> : null}
    </div>
    {error ? <p role="alert" className="rounded-md border border-l-4 border-l-destructive bg-card px-3 py-2 text-sm" data-testid="documents-page-error">{error}</p> : null}
    {notice ? <p role="status" className="rounded-md border border-l-4 border-l-emerald-500 bg-card px-3 py-2 text-sm" data-testid="documents-page-notice">{notice}</p> : null}
    {data ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="documents-counts">
      {([["waiting", "text-amber-700 dark:text-amber-300"], ["signedThisMonth", ""], ["declined", "text-rose-700 dark:text-rose-300"], ["silent", ""]] as const).map(([key, tone]) =>
        <div key={key} className="rounded-xl border bg-card p-4" data-testid={`documents-count-${key}`}>
          <p className={`text-2xl font-semibold tabular-nums ${data.counts[key] > 0 ? tone : ""}`}>{data.counts[key]}</p>
          <p className="text-sm text-muted-foreground">{t(`counts.${key}`)}</p>
        </div>)}
    </div> : null}
    {toAll ? <DocumentBatchSend onClose={() => setToAll(false)} onSent={text => { setToAll(false); setNotice(text); void load() }} /> : null}
    {picking ? <section className="space-y-4 rounded-xl border bg-card p-5" data-testid="documents-pick">
      {!person ? <>
        <label className="block space-y-1.5 text-sm"><span className="font-semibold">{t("pickEmployee")}</span>
          <Input className="min-h-11" autoFocus placeholder={t("searchEmployee")} value={query} onChange={event => setQuery(event.target.value)} data-testid="documents-pick-search" /></label>
        {people === null ? <p className="text-sm text-muted-foreground">{t("loading")}</p> : <ul className="divide-y">
          {found.map(one => <li key={one.id}><button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 py-2 text-left hover:text-primary" data-testid="documents-pick-person" onClick={() => void choose(one)}>
            <span className="font-medium">{one.name}</span><span className="text-sm text-muted-foreground">{one.position ?? ""}</span></button></li>)}
          {found.length === 0 ? <li className="py-2 text-sm text-muted-foreground">{t("noPeople")}</li> : null}
        </ul>}
        <Button type="button" variant="outline" className="min-h-11 rounded-full" onClick={close}>{t("cancel")}</Button>
      </> : !choices ? <p className="text-sm text-muted-foreground">{t("loading")}</p>
        : !choices.manageable ? <><p className="text-sm">{t("errors.ownCard")}</p><Button type="button" variant="outline" className="min-h-11 rounded-full" onClick={close}>{t("cancel")}</Button></>
        : <EmployeeDocumentSend agentId={person.id} name={person.name} choices={choices} onClose={close} onSent={text => { close(); setNotice(text); setTemplatesVersion(version => version + 1); void load() }} />}
    </section> : null}
    {data ? <section className="space-y-2 rounded-xl border bg-card p-5">
      <DocumentBatchList batches={data.batches ?? []} onChanged={() => void load()} />
      {data.documents.length || !data.batches?.length ? <EmployeeDocumentList rows={data.documents} showEmployee onChanged={() => void load()} /> : null}
      {data.more ? <p className="mt-3 text-sm text-muted-foreground">{t("more")}</p> : null}
    </section> : !error ? <p className="text-sm text-muted-foreground">{t("loading")}</p> : null}
    {data ? <SavedTemplatesCard key={templatesVersion} /> : null}
  </div>
}
