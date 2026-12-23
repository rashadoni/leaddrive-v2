"use client"

/**
 * Personnel → «Vəzifələr» (owner 2026-12-23, step 1 of docs/module-plans/hr-pay-and-orders.md): the company's positions by
 * unit — how many places, who holds them, the salary of a place, the job description and who has signed it — and
 * «Maaşlar», where everybody's present salary is written down at once. «Ştat cədvəli» is this list printed.
 *
 * A company starts with one press: the positions its employees' cards already name become the list. Who changes position
 * or salary later is moved from their own card, with an order (attendance-employee-pay.tsx).
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ChevronDown, FileSpreadsheet, FileText, Pencil, Plus, Printer, Send, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { FieldProblem, PROBLEM_FIELD, jumpToProblem } from "@/components/contracts/field-problem"
import { Face, FilePick, Notice, Picture, documentProblemKey, useDay } from "@/components/mtm/attendance-document-parts"
import { MtmAttendanceDepartmentField, departmentPayload, emptyDepartmentValue, type DepartmentValue } from "@/components/mtm/attendance-department-field"
import { askJson, useChangeRefusal, usePayText } from "@/components/mtm/attendance-employee-pay"
import { getCurrencySymbol } from "@/lib/currency"
import { cn } from "@/lib/utils"
import {
  INSTRUCTION_SECTIONS, INSTRUCTION_SECTION_MAX, POSITION_NAME_MAX, SAMPLE_INSTRUCTION, emptyInstruction, payField, payText, staffingTotals, type InstructionBody,
} from "@/lib/mtm/positions"
import type { InstructionView, PositionRow, PositionsPage } from "@/lib/mtm/positions-store"
import type { PayRoster } from "@/lib/mtm/employment-changes-store"

const BASE = "/api/v1/mtm/attendance/positions"
type Tell = { tone: "ok" | "warn" | "error"; text: string } | null
type Problem = { field: string; text: string } | null
const SHOWN = 30

function useRefusal() {
  const t = useTranslations("personnelPositions"), d = useTranslations("personnelDocuments")
  return useCallback((body: { code?: string; problem?: string } | null): { field: string | null; text: string } => {
    const [field, what] = (body?.problem ?? "").split(":")
    if (field && what && t.has(`problems.${field}.${what}`)) return { field, text: t(`problems.${field}.${what}`) }
    const own = `errors.${body?.code ?? ""}`
    return { field: null, text: t.has(own) ? t(own) : d(documentProblemKey(body?.code, body?.problem)) }
  }, [d, t])
}

export function MtmAttendancePositionsPage() {
  const t = useTranslations("personnelPositions"), locale = useLocale(), refusal = useRefusal()
  const [page, setPage] = useState<PositionsPage | null>(null), [failed, setFailed] = useState<string | null>(null)
  const [tab, setTab] = useState<"list" | "pay">("list"), [open, setOpen] = useState<string | null>(null), [adding, setAdding] = useState(false)
  const [tell, setTell] = useState<Tell>(null), [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    const answer = await askJson(BASE)
    if (answer.ok) { setPage(answer.data as PositionsPage); setFailed(null) } else setFailed(answer.body?.code === "MTM_ATTENDANCE_EMPLOYEE_ADMIN_REQUIRED" ? t("managersOnly") : t("loadFailed"))
  }, [t])
  useEffect(() => { void load() }, [load])
  useEffect(() => { const wanted = new URLSearchParams(window.location.search); if (wanted.get("tab") === "pay") setTab("pay"); setOpen(wanted.get("position")) }, [])
  const go = (next: { tab?: "list" | "pay"; position?: string | null }) => {
    if (next.tab) setTab(next.tab)
    if (next.position !== undefined) setOpen(next.position)
    const url = new URL(window.location.href), at = { tab: next.tab ?? tab, position: next.position === undefined ? open : next.position }
    if (at.tab === "pay") url.searchParams.set("tab", "pay"); else url.searchParams.delete("tab")
    if (at.position && at.tab === "list") url.searchParams.set("position", at.position); else url.searchParams.delete("position")
    window.history.replaceState(null, "", url)
  }

  const units = useMemo(() => {
    const groups = new Map<string, PositionRow[]>()
    for (const row of page?.positions ?? []) groups.set(row.unit, [...(groups.get(row.unit) ?? []), row])
    return [...groups].sort(([a], [b]) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b, "az"))
  }, [page])

  const title = <div className="min-w-0"><h1 className="text-2xl font-semibold">{t("pageTitle")}</h1><p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t("pageHint")}</p></div>
  if (failed) return <div className="space-y-4">{title}<Notice tone="error" testId="positions-failed">{failed}</Notice></div>
  if (!page) return <div className="space-y-4">{title}<p role="status" className="text-sm text-muted-foreground">{t("loading")}</p></div>

  const gather = async () => {
    setBusy(true); setTell(null)
    const answer = await askJson(`${BASE}/from-cards`, "POST")
    setBusy(false)
    if (!answer.ok) { setTell({ tone: "error", text: refusal(answer.body).text }); return }
    setTell({ tone: "ok", text: t("gathered", { count: (answer.data as { added: number }).added }) }); await load()
  }
  const switchAccess = async (value: boolean) => {
    setBusy(true)
    const answer = await askJson(`${BASE}/settings`, "PUT", { payAdminOnly: value })
    setBusy(false)
    if (!answer.ok) setTell({ tone: "error", text: refusal(answer.body).text })
    await load()
  }
  const totals = staffingTotals(page.positions.map((row) => ({ unit: row.unit, name: row.name, headcount: row.headcount, occupied: row.people.length, pay: row.pay })))
  const figures: Array<[string, string, string]> = [[t("figures.places"), String(totals.headcount), "places"], [t("figures.taken"), String(totals.occupied), "taken"], [t("figures.vacant"), String(totals.vacant), "vacant"],
    ...(page.seesPay ? [[t("figures.fund"), totals.fund.length ? totals.fund.map((one) => `${payText(one.cents, locale)} ${getCurrencySymbol(one.currency)}`).join(" + ") : "—", "fund"] as [string, string, string]] : [])]
  const unlisted = page.unlisted.reduce((sum, row) => sum + row.people, 0), names = page.unlisted.slice(0, 4).map((row) => row.name).join(", ") + (page.unlisted.length > 4 ? "…" : "")

  return <div className="@container space-y-6" data-testid="positions-page">
    <div className="flex flex-wrap items-end justify-between gap-3">{title}
      <div className="flex flex-wrap gap-2">
        {page.positions.length ? <><Button asChild variant="outline" className="min-h-11 rounded-full"><a href={`${BASE}/table`} target="_blank" rel="noreferrer" data-testid="positions-table-pdf"><Printer className="mr-2 h-4 w-4" aria-hidden="true" />{t("table")}</a></Button>
          <Button asChild variant="outline" className="min-h-11 rounded-full"><a href={`${BASE}/table?format=xlsx`} data-testid="positions-table-xlsx"><FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />Excel</a></Button></> : null}
        {adding ? null : <Button type="button" variant={page.positions.length === 0 ? "outline" : "default"} className="min-h-11 rounded-full" data-testid="position-new" onClick={() => { setAdding(true); setTell(null); go({ tab: "list", position: null }) }}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />{t("new")}</Button>}
      </div></div>
    {tell ? <Notice tone={tell.tone} testId="positions-tell">{tell.text}</Notice> : null}

    {!page.positions.length && !adding ? <section className="rounded-3xl border bg-card p-6 sm:p-8" data-testid="positions-first"><div className="flex flex-wrap items-center gap-5"><Picture name="hire" className="h-20 w-20" />
      <div className="min-w-0 flex-[1_1_18rem]"><h2 className="text-xl font-bold">{t(page.unlisted.length ? "firstTitle" : "firstEmptyTitle")}</h2><p className="mt-1 max-w-prose text-muted-foreground">{page.unlisted.length ? t("firstText", { count: page.unlisted.length, people: unlisted, names }) : t("firstEmptyText")}</p>
        {page.unlisted.length ? <Button type="button" className="mt-4 min-h-12 rounded-full px-6" disabled={busy} data-testid="positions-gather" onClick={() => void gather()}>{t("gather", { count: page.unlisted.length })}</Button> : null}</div></div></section> : null}

    {page.positions.length ? <dl className={cn("grid grid-cols-2 gap-2.5", page.seesPay ? "@[52rem]:grid-cols-4" : "@[52rem]:grid-cols-3")} data-testid="positions-figures">{figures.map(([label, value, key]) => <div key={key} className="flex flex-col-reverse justify-end rounded-2xl border bg-card px-4 py-3.5" data-testid={`positions-figure-${key}`}><dt className="text-sm text-muted-foreground">{label}</dt><dd className={cn("break-words text-xl font-bold tabular-nums", key === "vacant" && totals.vacant > 0 && "text-orange-700 dark:text-orange-300")}>{value}</dd></div>)}</dl> : null}

    {page.positions.length && page.unlisted.length ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-l-4 border-l-amber-500 bg-card px-4 py-3" data-testid="positions-unlisted"><p className="min-w-0 flex-[1_1_18rem] text-sm">{t("unlisted", { count: page.unlisted.length, names })}</p>
      <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} data-testid="positions-gather" onClick={() => void gather()}>{t("addToList")}</Button></div> : null}

    {page.seesPay && (page.positions.length || page.unlisted.length) ? <nav className="flex flex-wrap gap-2" aria-label={t("pageTitle")}>{(["list", "pay"] as const).map((one) => <button key={one} type="button" aria-current={tab === one ? "true" : undefined} data-testid={`positions-tab-${one}`} onClick={() => go({ tab: one })}
      className={cn("min-h-11 rounded-full border-2 px-5 text-sm font-semibold", tab === one ? "border-foreground" : "border-border text-muted-foreground hover:text-foreground")}>{t(`tabs.${one}`)}</button>)}</nav> : null}

    {tab === "pay" && page.seesPay ? <PayRosterTable onTell={setTell} /> : <>
      {adding ? <section className="rounded-3xl border-2 border-primary/40 bg-card p-4 sm:p-6" data-testid="position-add"><h2 className="mb-4 text-lg font-bold">{t("newTitle")}</h2>
        <PositionForm page={page} row={null} onCancel={() => setAdding(false)} onSaved={async (id) => { setAdding(false); setTell({ tone: "ok", text: t("added") }); await load(); go({ position: id }) }} /></section> : null}
      {units.map(([unit, rows]) => <section key={unit || "none"} className="rounded-3xl border bg-card p-4 sm:p-5" aria-label={unit || t("noUnit")}>
        <h2 className="mb-2 text-lg font-bold">{unit || t("noUnit")}</h2>
        <ul className="m-0 list-none divide-y p-0">{rows.map((row) => <PositionLine key={row.id} row={row} page={page} open={open === row.id} onToggle={() => { setTell(null); go({ position: open === row.id ? null : row.id }) }} onChanged={load} onTell={setTell} onRemoved={() => go({ position: null })} />)}</ul></section>)}
    </>}

    {page.isAdmin && page.positions.length ? <label className="flex min-h-11 items-start gap-3 rounded-2xl border bg-card px-4 py-3 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5 accent-orange-600" checked={page.payAdminOnly} disabled={busy} onChange={(event) => void switchAccess(event.target.checked)} data-testid="positions-pay-admin-only" />
      <span><b className="block">{t("adminOnly")}</b><span className="text-muted-foreground">{t("adminOnlyHint")}</span></span></label> : null}
  </div>
}

function PositionLine({ row, page, open, onToggle, onChanged, onTell, onRemoved }: { row: PositionRow; page: PositionsPage; open: boolean; onToggle: () => void; onChanged: () => Promise<void>; onTell: (tell: Tell) => void; onRemoved: () => void }) {
  const t = useTranslations("personnelPositions"), say = usePayText(), refusal = useRefusal()
  const [part, setPart] = useState<"edit" | "instruction" | null>(null), [busy, setBusy] = useState(false), [asking, setAsking] = useState(false)
  useEffect(() => { if (!open) { setPart(null); setAsking(false) } }, [open])
  const vacant = row.headcount - row.people.length, signed = row.people.filter((one) => one.instruction === "signed").length, left = row.people.filter((one) => one.instruction === "none").length
  const places = vacant < 0 ? t("over", { taken: row.people.length, count: row.headcount }) : vacant ? t("vacantOf", { taken: row.people.length, count: row.headcount, vacant }) : t("full", { count: row.headcount })
  const instruction = !row.instruction ? t("noInstruction") : !row.people.length ? t("hasInstruction") : signed === row.people.length ? t("allSigned") : t("signedOf", { signed, total: row.people.length })
  const act = async (url: string, method: string, text: (data: Record<string, number>) => string, after?: () => void) => {
    setBusy(true); onTell(null)
    const answer = await askJson(url, method)
    setBusy(false); setAsking(false)
    if (!answer.ok) { onTell({ tone: "error", text: refusal(answer.body).text }); return }
    onTell({ tone: "ok", text: text(answer.data as Record<string, number>) }); await onChanged(); after?.()
  }
  return <li data-testid="position-row" data-position={row.name}>
    <button type="button" aria-expanded={open} onClick={onToggle} className="grid w-full items-center gap-x-5 gap-y-1 rounded-xl px-2 py-3.5 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[46rem]:grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.3fr)_1.5rem]" data-testid="position-open">
      <span className="min-w-0 break-words text-base font-semibold">{row.name}</span>
      <span className={cn("text-sm", vacant !== 0 ? "font-semibold text-orange-700 dark:text-orange-300" : "text-muted-foreground")} data-testid="position-places">{places}</span>
      <span className="text-sm font-semibold tabular-nums" data-testid="position-pay">{page.seesPay ? row.pay ? say(row.pay) : <span className="font-normal text-muted-foreground">{t("noPay")}</span> : null}</span>
      <span className={cn("text-sm", !row.instruction || (row.people.length > 0 && signed < row.people.length) ? "text-orange-700 dark:text-orange-300" : "text-muted-foreground")} data-testid="position-instruction">{instruction}</span>
      <ChevronDown className={cn("h-5 w-5 text-muted-foreground transition-transform max-[46rem]:hidden", open && "rotate-180")} aria-hidden="true" />
    </button>
    {open ? <div className="space-y-5 px-2 pb-5 pt-2" data-testid="position-panel">
      {part === "edit" ? <PositionForm page={page} row={row} onCancel={() => setPart(null)} onSaved={async (_id, renamed) => { setPart(null); onTell({ tone: "ok", text: renamed ? t("savedRenamed", { count: renamed }) : t("saved") }); await onChanged() }} />
        : part === "instruction" ? <InstructionEditor row={row} onCancel={() => setPart(null)} onSaved={async (version, changed) => { setPart(null); onTell({ tone: "ok", text: changed ? t("instructionSaved", { version }) : t("instructionSame") }); await onChanged() }} />
        : <>
          {row.people.length ? <ul className="m-0 grid list-none gap-2 p-0 @[40rem]:grid-cols-2 @[60rem]:grid-cols-3" data-testid="position-people">{row.people.map((one) => <li key={one.id}><Link href={`/mtm/attendance/people/${encodeURIComponent(one.id)}?tab=pay`} prefetch={false} className="flex min-h-14 items-center gap-3 rounded-2xl bg-muted/50 p-2.5 hover:bg-muted">
            <Face name={one.name} state={row.instruction ? (one.instruction === "signed" ? "signed" : one.instruction === "waiting" ? "waiting" : undefined) : undefined} /><span className="min-w-0"><span className="block break-words font-semibold leading-snug">{one.name}</span>{row.instruction ? <span className="block text-sm text-muted-foreground">{t(`reader.${one.instruction}`)}</span> : null}</span></Link></li>)}</ul>
            : <p className="text-sm text-muted-foreground">{t("nobody")}</p>}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {row.instruction && left ? <Button type="button" className="min-h-11 rounded-full" disabled={busy} data-testid="position-instruction-send" onClick={() => void act(`${BASE}/${encodeURIComponent(row.id)}/instruction/send`, "POST", (data) => data.notDelivered ? t("instructionSentSome", { total: data.total, missed: data.notDelivered }) : t("instructionSent", { total: data.total }))}><Send className="mr-2 h-4 w-4" aria-hidden="true" />{t("sendInstruction", { count: left })}</Button> : null}
            <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} data-testid="position-instruction-edit" onClick={() => setPart("instruction")}><FileText className="mr-2 h-4 w-4" aria-hidden="true" />{t(row.instruction ? "changeInstruction" : "writeInstruction")}</Button>
            {row.instruction ? <Button asChild variant="outline" className="min-h-11 rounded-full"><a href={`${BASE}/${encodeURIComponent(row.id)}/instruction/file`} target="_blank" rel="noreferrer" data-testid="position-instruction-pdf">{t("openInstruction")}</a></Button> : null}
            <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} data-testid="position-edit" onClick={() => setPart("edit")}><Pencil className="mr-2 h-4 w-4" aria-hidden="true" />{t("edit")}</Button>
            {row.people.length ? null : asking ? <><Button type="button" variant="destructive" className="min-h-11 rounded-full" disabled={busy} data-testid="position-remove-yes" onClick={() => void act(`${BASE}/${encodeURIComponent(row.id)}`, "DELETE", () => t("removed"), onRemoved)}>{t("removeYes")}</Button><Button type="button" variant="ghost" className="min-h-11 rounded-full" onClick={() => setAsking(false)}>{t("cancel")}</Button></>
              : <Button type="button" variant="ghost" className="min-h-11 rounded-full text-destructive" disabled={busy} data-testid="position-remove" onClick={() => setAsking(true)}><Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />{t("remove")}</Button>}
          </div></>}
    </div> : null}
  </li>
}

function Field({ id, label, hint, problem, children }: { id: string; label: string; hint?: ReactNode; problem?: string | null; children: ReactNode }) {
  return <div className="min-w-0 space-y-1.5"><label htmlFor={id} className="block text-sm font-medium">{label}</label>{children}{problem ? <FieldProblem text={problem} /> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}</div>
}

function PositionForm({ page, row, onCancel, onSaved }: { page: PositionsPage; row: PositionRow | null; onCancel: () => void; onSaved: (id: string, renamed: number) => Promise<void> }) {
  const t = useTranslations("personnelPositions"), refusal = useRefusal()
  const [name, setName] = useState(row?.name ?? ""), [headcount, setHeadcount] = useState(String(row?.headcount ?? 1)), [pay, setPay] = useState(payField(row?.pay?.cents ?? null))
  const [unit, setUnit] = useState<DepartmentValue>(emptyDepartmentValue(row?.departmentId ?? null, row?.teamId ?? null)), [busy, setBusy] = useState(false), [problem, setProblem] = useState<Problem>(null), [error, setError] = useState<string | null>(null)
  const at = (field: string) => (problem?.field === field ? problem.text : null)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setProblem(null); setError(null)
    const answer = await askJson(row ? `${BASE}/${encodeURIComponent(row.id)}` : BASE, row ? "PATCH" : "POST", { name, headcount, ...departmentPayload(unit), ...(page.seesPay ? { pay } : {}) })
    setBusy(false)
    if (!answer.ok) { const { field, text } = refusal(answer.body); if (field) { setProblem({ field, text }); window.setTimeout(() => jumpToProblem(`position-${field}`), 40) } else setError(text); return }
    const saved = answer.data as { id: string; renamed: number }
    await onSaved(saved.id, saved.renamed)
  }
  return <form onSubmit={save} className="space-y-4" aria-label={t(row ? "edit" : "newTitle")} data-testid="position-form">
    <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
      <Field id="position-name" label={t("name")} problem={at("name")} hint={row && row.people.length ? t("nameHint", { count: row.people.length }) : null}><Input id="position-name" autoFocus maxLength={POSITION_NAME_MAX} className={cn("min-h-11", at("name") && PROBLEM_FIELD)} placeholder={t("nameExample")} value={name} disabled={busy} onChange={(event) => { setName(event.target.value); setProblem(null) }} /></Field>
      <Field id="position-headcount" label={t("headcount")} problem={at("headcount")}><Input id="position-headcount" inputMode="numeric" className={cn("min-h-11", at("headcount") && PROBLEM_FIELD)} value={headcount} disabled={busy} onChange={(event) => { setHeadcount(event.target.value); setProblem(null) }} /></Field>
      <MtmAttendanceDepartmentField id="position-unit" teams={page.teams} departments={page.departments} value={unit} disabled={busy} onChange={setUnit} />
      {page.seesPay ? <Field id="position-pay" label={t("pay", { currency: getCurrencySymbol(page.currency) })} problem={at("pay")} hint={t("payHint")}><Input id="position-pay" inputMode="decimal" className={cn("min-h-11", at("pay") && PROBLEM_FIELD)} value={pay} disabled={busy} onChange={(event) => { setPay(event.target.value); setProblem(null) }} /></Field> : null}
    </div>
    {error ? <Notice tone="error" testId="position-error">{error}</Notice> : null}
    <div className="flex flex-wrap gap-2"><Button type="submit" className="min-h-11 rounded-full px-6" disabled={busy} data-testid="position-save">{t(busy ? "saving" : "save")}</Button><Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} onClick={onCancel}>{t("cancel")}</Button></div>
  </form>
}

function InstructionEditor({ row, onCancel, onSaved }: { row: PositionRow; onCancel: () => void; onSaved: (version: number, changed: boolean) => Promise<void> }) {
  const t = useTranslations("personnelPositions"), refusal = useRefusal(), when = useDay(), url = `${BASE}/${encodeURIComponent(row.id)}/instruction`
  const [view, setView] = useState<InstructionView | null>(null), [body, setBody] = useState<InstructionBody>(emptyInstruction()), [own, setOwn] = useState(false), [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<Problem>(null), [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let gone = false
    void askJson(url).then((answer) => {
      if (gone) return
      if (!answer.ok) { setError(refusal(answer.body).text); setView({ body: null, versions: [] }); return }
      const kept = answer.data as InstructionView
      setView(kept); if (kept.body) setBody(kept.body); setOwn(kept.versions[0]?.kind === "file")
    })
    return () => { gone = true }
  }, [refusal, url])
  if (!view) return <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p>
  const empty = INSTRUCTION_SECTIONS.every((section) => !body[section].trim())
  const save = async () => {
    if (busy) return
    if (own && !file) { setError(t("pickPdf")); return }
    setBusy(true); setProblem(null); setError(null)
    let answer: Awaited<ReturnType<typeof askJson>>
    if (own) {
      const form = new FormData(); form.set("file", file!)
      answer = await fetch(url, { method: "PUT", body: form }).then(async (response) => { const said = await response.json().catch(() => null); return response.ok && said?.success ? { ok: true as const, data: said.data as never } : { ok: false as const, body: said } }).catch(() => ({ ok: false as const, body: null }))
    } else answer = await askJson(url, "PUT", body)
    setBusy(false)
    if (!answer.ok) { const { field, text } = refusal(answer.body); if (field) { setProblem({ field, text }); window.setTimeout(() => jumpToProblem(`instruction-${field}`), 40) } else setError(text); return }
    const saved = answer.data as { version: number; changed: boolean }
    await onSaved(saved.version, saved.changed)
  }
  return <div className="space-y-4" data-testid="instruction-editor">
    <div className="flex flex-wrap items-center gap-2">{([false, true] as const).map((one) => <button key={String(one)} type="button" aria-pressed={own === one} disabled={busy} data-testid={one ? "instruction-own" : "instruction-text"} onClick={() => { setOwn(one); setError(null) }}
      className={cn("min-h-11 rounded-full border-2 px-5 text-sm font-semibold", own === one ? "border-orange-600 text-orange-700 dark:text-orange-300" : "border-border hover:border-foreground/40")}>{t(one ? "ownPdf" : "writeText")}</button>)}
      {!own && empty ? <Button type="button" variant="ghost" className="min-h-11 rounded-full text-orange-700 dark:text-orange-300" disabled={busy} data-testid="instruction-sample" onClick={() => { setBody(SAMPLE_INSTRUCTION); setProblem(null) }}>{t("fromSample")}</Button> : null}</div>
    {own ? <div className="rounded-2xl border-2 border-dashed p-4"><FilePick accept="application/pdf,.pdf" file={file} disabled={busy} testId="instruction-file" onPick={(picked) => { setFile(picked); setError(null) }} /><p className="mt-2 text-sm text-muted-foreground">{t("ownPdfHint")}</p></div>
      : <div className="grid gap-4 @[52rem]:grid-cols-2">{INSTRUCTION_SECTIONS.map((section) => <Field key={section} id={`instruction-${section}`} label={t(`sections.${section}`)} problem={problem?.field === section ? problem.text : null} hint={section === "duties" ? t("sectionHint") : null}>
        <textarea id={`instruction-${section}`} rows={section === "requirements" ? 4 : 6} maxLength={INSTRUCTION_SECTION_MAX} className={cn("w-full rounded-xl border bg-background px-3.5 py-2.5 text-sm leading-relaxed", problem?.field === section && PROBLEM_FIELD)} placeholder={t(`sectionExamples.${section}`)} value={body[section]} disabled={busy} onChange={(event) => { setBody({ ...body, [section]: event.target.value }); setProblem(null) }} /></Field>)}</div>}
    {error ? <Notice tone="error" testId="instruction-error">{error}</Notice> : null}
    <p className="text-xs text-muted-foreground">{t("instructionNote")}{view.versions.length ? ` ${t("versions", { version: view.versions[0].version, date: when.day(view.versions[0].savedAt) })}` : ""}</p>
    <div className="flex flex-wrap gap-2"><Button type="button" className="min-h-11 rounded-full px-6" disabled={busy} data-testid="instruction-save" onClick={() => void save()}>{t(busy ? "saving" : "saveInstruction")}</Button><Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} onClick={onCancel}>{t("cancel")}</Button></div>
  </div>
}

/** Everybody's present salary: written once here for those who have none; changed later from the card, with an order. */
function PayRosterTable({ onTell }: { onTell: (tell: Tell) => void }) {
  const t = useTranslations("personnelPositions"), say = usePayText(), when = useDay(), refusal = useChangeRefusal()
  const [roster, setRoster] = useState<PayRoster | null>(null), [failed, setFailed] = useState(false), [typed, setTyped] = useState<Record<string, string>>({}), [from, setFrom] = useState(""), [query, setQuery] = useState(""), [busy, setBusy] = useState(false)
  const [wrong, setWrong] = useState<{ id: string; text: string } | null>(null), [all, setAll] = useState(false)
  const load = useCallback(async () => {
    const answer = await askJson(`${BASE}/pay`)
    if (!answer.ok) { setFailed(true); return }
    const next = answer.data as PayRoster
    setRoster(next); setFailed(false); setFrom((current) => current || `${next.today.slice(0, 8)}01`)
  }, [])
  useEffect(() => { void load() }, [load])
  if (failed) return <Notice tone="error">{t("loadFailed")}</Notice>
  if (!roster) return <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p>
  const missing = roster.people.filter((one) => !one.pay && one.open && !one.own), fillable = missing.filter((one) => one.suggested && !typed[one.id]?.trim())
  const changed = roster.people.filter((one) => one.open && !one.own && typed[one.id]?.trim() && typed[one.id].trim() !== payField(one.pay?.cents ?? null))
  const fold = (value: string) => value.toLocaleLowerCase("az"), found = roster.people.filter((one) => !query.trim() || fold(`${one.name} ${one.position ?? ""} ${one.unit}`).includes(fold(query.trim())))
  const shown = all || query.trim() ? found : found.slice(0, SHOWN)
  const save = async () => {
    if (busy || !changed.length) return
    setBusy(true); setWrong(null); onTell(null)
    const answer = await askJson(`${BASE}/pay`, "POST", { from, people: changed.slice(0, 200).map((one) => ({ agentId: one.id, pay: typed[one.id] })) })
    setBusy(false)
    if (!answer.ok) {
      const text = refusal(answer.body).text, id = answer.body?.detail?.agentIds?.[0]
      if (id) { setAll(true); setWrong({ id, text }); window.setTimeout(() => jumpToProblem(`roster-${id}`), 60) } else onTell({ tone: "error", text })
      return
    }
    setTyped({}); onTell({ tone: "ok", text: t("paysSaved", { count: (answer.data as { written: number }).written }) }); await load()
  }
  return <section className="space-y-4 rounded-3xl border bg-card p-4 sm:p-6" data-testid="pay-roster">
    <div><h2 className="text-lg font-bold">{t("rosterTitle")}</h2><p className="mt-1 max-w-prose text-sm text-muted-foreground">{missing.length ? t("rosterMissing", { count: missing.length }) : t("rosterFull")}</p></div>
    <div className="flex flex-wrap items-end gap-3">
      <Input type="search" className="min-h-11 flex-[1_1_14rem] rounded-xl" placeholder={t("search")} aria-label={t("search")} value={query} onChange={(event) => setQuery(event.target.value)} data-testid="roster-search" />
      <div className="space-y-1.5"><label htmlFor="roster-from" className="block text-sm font-medium">{t("rosterFrom")}</label><Input id="roster-from" type="date" max={roster.today} className="min-h-11" value={from} disabled={busy} onChange={(event) => setFrom(event.target.value)} /></div>
      {fillable.length ? <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} data-testid="roster-fill" onClick={() => { setTyped((current) => ({ ...current, ...Object.fromEntries(fillable.map((one) => [one.id, payField(one.suggested!.cents)])) })); setAll(true) }}>{t("fillFromPositions", { count: fillable.length })}</Button> : null}
    </div>
    <ul className="m-0 list-none divide-y p-0">{shown.map((one) => { const edits = one.open && !one.own; return <li key={one.id} className="grid items-center gap-x-5 gap-y-2 py-3 @[46rem]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.2fr)]" data-testid="roster-row" data-person={one.id}>
      <div className="flex min-w-0 items-center gap-3"><Face name={one.name} /><div className="min-w-0"><Link href={`/mtm/attendance/people/${encodeURIComponent(one.id)}?tab=pay`} prefetch={false} className="block break-words font-semibold hover:underline">{one.name}</Link><span className="block break-words text-sm text-muted-foreground">{[one.position, one.unit].filter(Boolean).join(" · ") || t("noPosition")}</span></div></div>
      {edits ? <div><Input id={`roster-${one.id}`} inputMode="decimal" aria-label={t("payOf", { name: one.name })} className={cn("min-h-11 tabular-nums", wrong?.id === one.id && PROBLEM_FIELD)} placeholder={one.suggested ? payField(one.suggested.cents) : "0"} value={typed[one.id] ?? payField(one.pay?.cents ?? null)} disabled={busy} onChange={(event) => { setTyped({ ...typed, [one.id]: event.target.value }); setWrong(null) }} />{wrong?.id === one.id ? <FieldProblem text={wrong.text} /> : null}</div>
        : <span className="text-base font-semibold tabular-nums">{one.pay ? say(one.pay) : <span className="font-normal text-muted-foreground">{t("noPay")}</span>}</span>}
      <span className={cn("text-sm", one.waiting ? "font-semibold text-orange-700 dark:text-orange-300" : "text-muted-foreground")}>{one.waiting ? t(one.waiting === "scheduled" ? "changeScheduled" : "changeWaiting") : one.own ? t("ownRow") : one.since ? t("since", { date: when.full(one.since) }) : t("notWritten")}</span>
    </li> })}</ul>
    {!shown.length ? <p className="text-sm text-muted-foreground">{t("noneFound")}</p> : found.length > shown.length ? <Button type="button" variant="ghost" className="min-h-11 rounded-full" onClick={() => setAll(true)}>{t("showAll", { count: found.length })}</Button> : null}
    <div className="flex flex-wrap items-center gap-3"><Button type="button" className="min-h-12 rounded-full px-6" disabled={busy || !changed.length} data-testid="roster-save" onClick={() => void save()}>{changed.length ? t("savePays", { count: changed.length }) : t("save")}</Button><span className="text-sm text-muted-foreground">{t("rosterLater")}</span></div>
  </section>
}
