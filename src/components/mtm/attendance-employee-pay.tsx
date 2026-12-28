"use client"

/**
 * An employee's card → «Maaş və keçirilmə» (owner 2026-12-23, step 1 of docs/module-plans/hr-pay-and-orders.md, mock
 * docs/mockups/personnel-pay — «Давай, шаг 1»): what is in force today, what waits for a signature or for its day, what
 * was — and three things to do: move to another position, change the salary, stand in for somebody.
 *
 * The order is on the screen while the form is being filled in: the same words the PDF will have
 * (src/lib/mtm/employment-changes.ts). A refusal is said at its field. The sum is shown here and not on the card's tile.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { FileText, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { MoreMenu, type MoreMenuItem } from "@/app/(dashboard)/mtm/settings/more-menu"
import { FIELD, Notice, PaperSheet, Picture, documentProblemKey, useDay, type DocumentPicture } from "@/components/mtm/attendance-document-parts"
import { FieldProblem, PROBLEM_FIELD, jumpToProblem } from "@/components/contracts/field-problem"
import { getCurrencySymbol } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { payField, payText, readPay, type Pay } from "@/lib/mtm/positions"
import {
  CHANGE_KINDS, CHANGE_NUMBER_MAX, CHANGE_REASON_MAX, changeOrderText, noticeTooShort, stillOpen,
  type ChangeInitiative, type ChangeKind, type ChangeState, type Terms,
} from "@/lib/mtm/employment-changes"
import type { ChangeView, EmploymentTerms, TermsView } from "@/lib/mtm/employment-changes-store"

const API = "/api/v1/mtm/attendance"
export const CHANGE_PICTURE: Record<ChangeKind | "start", DocumentPicture> = { transfer: "change", salary: "salary", acting: "acting", start: "salary" }
type Tell = { tone: "ok" | "warn" | "error"; text: string } | null
/** Who signs for the company unless somebody else is chosen: the director the papers name, when they work in the CRM. */
const usualSigner = (terms: EmploymentTerms) => (terms.companySigners.find((one) => one.name.trim().toLowerCase() === terms.company.director?.trim().toLowerCase()) ?? terms.companySigners[0])?.id ?? ""
type Draft = { kind: ChangeKind; positionId: string; pay: string; allowance: string; actingFor: string; effectiveFrom: string; effectiveTo: string; initiative: ChangeInitiative; reason: string; number: string; issuedOn: string; companySignerId: string; withInstruction: boolean }

export function usePayText() {
  const locale = useLocale()
  return useCallback((pay: Pay) => `${payText(pay.cents, locale)} ${getCurrencySymbol(pay.currency)}`, [locale])
}

/** What a refusal says: at a field of the form, or a line under it. */
export function useChangeRefusal() {
  const t = useTranslations("personnelPay"), d = useTranslations("personnelDocuments")
  return useCallback((body: { code?: string; problem?: string } | null): { field: string | null; text: string } => {
    const code = body?.code ?? "", [field, what] = (body?.problem ?? "").split(":")
    if (code === "MTM_ATTENDANCE_CHANGE_INVALID" && field && what) {
      const key = `problems.${field}.${what}`
      return { field, text: t.has(key) ? t(key) : t.has(`problems.any.${what}`) ? t(`problems.any.${what}`) : t("errors.failed") }
    }
    const own = `errors.${code}`
    if (t.has(own)) return { field: null, text: t(own) }
    return { field: null, text: d(documentProblemKey(code, body?.problem)) }
  }, [d, t])
}

export async function askJson(url: string, method = "GET", body?: unknown): Promise<{ ok: true; data: never } | { ok: false; body: { code?: string; problem?: string; detail?: { agentIds?: string[]; candidateId?: string } } | null }> {
  try {
    const response = await fetch(url, { method, cache: "no-store", ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
    const answer = await response.json().catch(() => null)
    return response.ok && answer?.success === true ? { ok: true, data: answer.data as never } : { ok: false, body: answer }
  } catch { return { ok: false, body: null } }
}

function FormField({ id, label, hint, problem, children }: { id: string; label: string; hint?: ReactNode; problem?: string | null; children: ReactNode }) {
  return <div className="min-w-0 space-y-1.5"><label htmlFor={id} className="block text-sm font-semibold">{label}</label>{children}
    {problem ? <FieldProblem text={problem} /> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}</div>
}

const STATE_WORDS: Record<ChangeState, string> = {
  unsigned: "text-orange-700 dark:text-orange-300", late: "text-rose-700 dark:text-rose-400", scheduled: "text-sky-700 dark:text-sky-300",
  active: "text-emerald-700 dark:text-emerald-400", ended: "text-muted-foreground", cancelled: "text-muted-foreground",
}

/** The words of the paper from what is on the screen now; an empty field is an empty line. */
function draftPaper(terms: EmploymentTerms, draft: Draft, employee: string) {
  const words = (view: TermsView): Terms => ({ position: view.position, department: view.unit || null, team: null, departmentId: null, teamId: null, pay: view.pay })
  const before = words(terms.current), place = terms.positions.find((one) => one.id === draft.positionId) ?? null
  const pay = readPay(draft.pay), allowance = readPay(draft.allowance), sum = (read: typeof pay): Pay | null => (read.ok && read.cents !== null ? { cents: read.cents, currency: terms.currency } : null)
  const [who, id] = draft.actingFor.split(":"), colleague = who === "agent" ? terms.colleagues.find((one) => one.id === id) : null, empty = who === "position" ? terms.positions.find((one) => one.id === id) : null
  return changeOrderText({
    kind: draft.kind, effectiveFrom: draft.effectiveFrom, effectiveTo: draft.effectiveTo || null, initiative: draft.initiative, number: draft.number, issuedOn: draft.issuedOn,
    details: {
      employee, company: terms.company, contract: terms.contract, before, after: { ...before, ...(draft.kind === "transfer" ? { position: place?.name ?? null, department: place ? place.unit || before.department : null } : {}), pay: sum(pay) },
      allowance: sum(allowance), actingFor: colleague ? { name: colleague.name, position: colleague.position } : empty ? { name: null, position: empty.name } : null,
      positionId: null, instruction: null, reason: draft.reason.trim(),
    },
  })
}

export function EmployeePayPanel({ agentId, name, onChanged }: { agentId: string; name: string; /** The card itself may have changed: a transfer came into force. */ onChanged?: () => void }) {
  const t = useTranslations("personnelPay"), say = usePayText(), when = useDay(), refusal = useChangeRefusal()
  const base = `${API}/employees/${encodeURIComponent(agentId)}/changes`
  const [terms, setTerms] = useState<EmploymentTerms | null>(null), [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null), [busy, setBusy] = useState(false), [tell, setTell] = useState<Tell>(null)
  const [problem, setProblem] = useState<{ field: string; text: string } | null>(null)
  const [first, setFirst] = useState<{ pay: string; from: string } | null>(null), [asking, setAsking] = useState<{ id: string; what: "paper" | "cancel" | "send"; value: string } | null>(null)

  const load = useCallback(async () => {
    const answer = await askJson(base)
    if (answer.ok) { setTerms(answer.data as EmploymentTerms); setFailed(false) } else setFailed(true)
  }, [base])
  useEffect(() => { void load() }, [load])

  const set = (next: Partial<Draft>, field?: string) => { setDraft((current) => (current ? { ...current, ...next } : current)); if (problem && (!field || problem.field === field)) setProblem(null) }
  const at = (field: string) => (problem?.field === field ? problem.text : null)
  const paper = useMemo(() => terms && draft ? draftPaper(terms, draft, name) : null, [draft, name, terms])

  if (failed) return <Notice tone="error" testId="pay-failed">{t("loadFailed")} <button type="button" className="font-semibold underline" onClick={() => void load()}>{t("retry")}</button></Notice>
  if (!terms) return <p role="status" className="text-muted-foreground">{t("loading")}</p>

  const { current } = terms, waiting = terms.changes.filter((one) => stillOpen(one.state)), line = waiting.find((one) => one.kind !== "acting") ?? null
  const start = (kind: ChangeKind) => {
    setTell(null); setProblem(null); setFirst(null); setAsking(null)
    setDraft({ kind, positionId: "", pay: "", allowance: "", actingFor: "", effectiveFrom: terms.today, effectiveTo: "", initiative: "agreed", reason: "", number: terms.nextNumber, issuedOn: terms.today, companySignerId: usualSigner(terms), withInstruction: true })
    window.setTimeout(() => document.getElementById("pay-form")?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }), 40)
  }
  const refuse = (body: Parameters<typeof refusal>[0]) => {
    const { field, text } = refusal(body)
    if (field) { setProblem({ field, text }); window.setTimeout(() => jumpToProblem(`pay-${field}`), 40) } else setTell({ tone: "error", text })
  }
  const done = async (text: string, tone: "ok" | "warn" = "ok") => { setDraft(null); setFirst(null); setAsking(null); setProblem(null); setTell({ tone, text }); await load(); onChanged?.() }

  const submit = async (how: "send" | "paper") => {
    if (!draft || busy) return
    setBusy(true); setTell(null); setProblem(null)
    const answer = await askJson(base, "POST", { ...draft, how })
    setBusy(false)
    if (!answer.ok) return refuse(answer.body)
    const sent = answer.data as { firstSigner: string | null; delivery: { whatsapp: string | null; email: string | null } | null }
    if (how === "paper") return done(t("writtenPaper"))
    const reached = sent.delivery?.whatsapp === "sent" || sent.delivery?.email === "sent"
    return done(t(reached ? "sent" : "sentNoDelivery", { name: sent.firstSigner ?? "" }), reached ? "ok" : "warn")
  }
  const preview = async () => {
    if (!draft || busy) return
    setBusy(true); setTell(null); setProblem(null)
    try {
      const response = await fetch(`${base}/preview`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(draft) })
      if (!response.ok) refuse(await response.json().catch(() => null))
      else window.open(URL.createObjectURL(await response.blob()), "_blank", "noopener")
    } catch { setTell({ tone: "error", text: t("errors.failed") }) } finally { setBusy(false) }
  }
  const saveFirst = async () => {
    if (!first || busy) return
    setBusy(true); setTell(null); setProblem(null)
    const answer = await askJson(`${API}/positions/pay`, "POST", { from: first.from, people: [{ agentId, pay: first.pay }] })
    setBusy(false)
    if (!answer.ok) return refuse(answer.body)
    return done(t("firstSaved"))
  }
  const act = async (change: ChangeView) => {
    if (!asking || busy) return
    setBusy(true); setTell(null)
    const body = asking.what === "paper" ? { action: "paper", signedOn: asking.value } : asking.what === "cancel" ? { action: "cancel", reason: asking.value } : { action: "send", companySignerId: asking.value }
    const answer = await askJson(`${base}/${encodeURIComponent(change.id)}`, "POST", body)
    setBusy(false)
    if (!answer.ok) { setTell({ tone: "error", text: refusal(answer.body).text }); return }
    await done(t(asking.what === "paper" ? "signedPaper" : asking.what === "cancel" ? "cancelled" : "sentAgain"))
  }

  const facts: Array<[string, ReactNode, string]> = [
    [t("position"), current.position ?? <span className="font-normal text-muted-foreground">{t("noPosition")}</span>, "pay-now-position"],
    [t("unit"), current.unit || <span className="font-normal text-muted-foreground">—</span>, "pay-now-unit"],
    ...(terms.seesPay ? [[t("salary"), current.pay ? <>{say(current.pay)}{current.since ? <span className="block text-sm font-normal text-muted-foreground">{t("since", { date: when.full(current.since) })}</span> : null}</> : <span className="font-normal text-muted-foreground">{t("noSalary")}</span>, "pay-now-salary"] as [string, ReactNode, string]] : []),
  ]
  const place = draft?.kind === "transfer" ? terms.positions.find((one) => one.id === draft.positionId) ?? null : null
  const choices = terms.positions.filter((one) => !one.current)

  /** The newest signed one whose day has come: the list is newest first, so of two on one day the first is it. */
  const inForce = terms?.changes.reduce<EmploymentTerms["changes"][number] | null>((best, one) => (one.state === "active" && one.kind !== "acting" && (!best || one.effectiveFrom > best.effectiveFrom) ? one : best), null)?.id ?? null
  const changeLine = (change: ChangeView) => {
    const open = stillOpen(change.state), out = change.document?.status === "waiting"
    const what = change.kind === "start" ? t("line.start") : change.kind === "transfer" ? t("line.transfer", { from: change.before.position ?? "—", to: change.after.position ?? "—" })
      : change.kind === "salary" ? t("line.salary") : t("line.acting", { whom: [change.actingFor?.name, change.actingFor?.position].filter(Boolean).join(", ") || "—" })
    const sums = change.kind === "acting" ? (change.allowance ? (change.allowance.cents ? t("addition", { sum: say(change.allowance) }) : t("noAddition")) : null)
      : change.after.pay ? (change.before.pay && change.before.pay.cents !== change.after.pay.cents ? `${say(change.before.pay)} → ${say(change.after.pay)}` : say(change.after.pay)) : null
    const days = change.effectiveTo ? t("period", { from: when.full(change.effectiveFrom), to: when.full(change.effectiveTo) }) : t("fromDay", { date: when.full(change.effectiveFrom) })
    // A salary or a position another one has since replaced is history, not «in force».
    const past = change.state === "active" && change.kind !== "acting" && change.id !== inForce
    const state = past ? t("state.replaced") : change.state === "cancelled" && change.kind === "start" ? t("state.corrected") : out ? t("state.waitingFor", { name: change.document?.waitingFor ?? "" })
      : change.document && open && change.state !== "scheduled" && change.document.status !== "signed" ? t(`state.document.${change.document.status}`) : t(`state.${change.state}`, { date: when.full(change.effectiveFrom) })
    const file = `${base}/${encodeURIComponent(change.id)}/file`
    const items: MoreMenuItem[] = [
      ...(change.kind !== "start" && terms.seesPay ? [{ key: "pdf", label: t("pdf"), icon: <FileText className="h-4 w-4" />, onSelect: () => { window.open(file, "_blank", "noopener") }, testId: "change-pdf" }] : []),
      ...(change.cancellable ? [{ key: "cancel", label: t("cancelChange"), onSelect: () => setAsking({ id: change.id, what: "cancel" as const, value: "" }), danger: true, testId: "change-cancel" }] : []),
    ]
    const ask = asking?.id === change.id ? asking : null
    return <li key={change.id} className="grid gap-3 py-4 @[44rem]:grid-cols-[minmax(0,1fr)_auto] @[44rem]:items-center" data-testid="pay-change" data-state={change.state}>
      <div className="flex min-w-0 items-start gap-3.5"><Picture name={CHANGE_PICTURE[change.kind]} />
        <div className={cn("min-w-0", change.state === "cancelled" && "opacity-60")}>
          <p className="break-words font-semibold leading-snug">{what}</p>
          <p className="text-sm text-muted-foreground">{[sums, days, change.number ? t("order", { number: change.number }) : null].filter(Boolean).join(" · ")}</p>
          <p className={cn("mt-0.5 break-words text-sm font-semibold", past ? "font-normal text-muted-foreground" : STATE_WORDS[change.state])} data-testid="pay-change-state">{state}{change.state === "cancelled" && change.kind !== "start" && change.cancelReason ? `: ${change.cancelReason}` : ""}</p>
          {change.state === "late" || change.state === "unsigned" ? <p className="mt-0.5 text-sm text-muted-foreground">{t("lateHint")}</p> : null}
        </div></div>
      <div className="flex flex-wrap items-center gap-2 @[44rem]:justify-end">
        {terms.editable && (change.state === "unsigned" || change.state === "late") && !ask ? <>
          {out ? null : <Button type="button" variant="outline" className="min-h-11 rounded-full" data-testid="change-send" disabled={busy} onClick={() => setAsking({ id: change.id, what: "send", value: usualSigner(terms) })}>{t("sendToSign")}</Button>}
          <Button type="button" variant="outline" className="min-h-11 rounded-full" data-testid="change-paper" disabled={busy} onClick={() => setAsking({ id: change.id, what: "paper", value: terms.today })}>{t("signedOnPaper")}</Button></> : null}
        {items.length && !ask ? <MoreMenu items={items} testId="change-more" className="[&>button]:min-h-11 [&>button]:px-4 max-sm:[&>span]:left-0 max-sm:[&>span]:right-auto" /> : null}
      </div>
      {ask ? <div className="flex flex-wrap items-end gap-3 rounded-2xl bg-muted/50 p-4 @[44rem]:col-span-2" data-testid={`change-ask-${ask.what}`}>
        <div className="min-w-0 flex-[1_1_16rem] space-y-1.5"><label htmlFor="change-ask" className="block text-sm font-semibold">{t(ask.what === "paper" ? "whenSigned" : ask.what === "cancel" ? "whyCancel" : "companySigner")}</label>
          {ask.what === "send" ? <select id="change-ask" className={FIELD} value={ask.value} disabled={busy} onChange={(event) => setAsking({ ...ask, value: event.target.value })}>{terms.companySigners.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>
            : <Input id="change-ask" type={ask.what === "paper" ? "date" : "text"} max={ask.what === "paper" ? terms.today : undefined} maxLength={300} className="min-h-12 rounded-xl text-base" value={ask.value} disabled={busy} onChange={(event) => setAsking({ ...ask, value: event.target.value })} />}</div>
        <Button type="button" className="min-h-12 rounded-full px-6" variant={ask.what === "cancel" ? "destructive" : "default"} disabled={busy || !ask.value.trim()} data-testid="change-ask-yes" onClick={() => void act(change)}>{t(ask.what === "paper" ? "signedOnPaper" : ask.what === "cancel" ? "cancelChange" : "sendToSign")}</Button>
        <Button type="button" variant="ghost" className="min-h-12 rounded-full" disabled={busy} onClick={() => setAsking(null)}>{t("back")}</Button>
      </div> : null}
    </li>
  }

  return <div className="@container space-y-6" data-testid="employee-pay">
    <dl className="grid gap-x-7 gap-y-4 sm:grid-cols-3">{facts.map(([label, value, testId]) => <div key={label} className="min-w-0" data-testid={testId}><dt className="text-sm text-muted-foreground">{label}</dt><dd className="mt-0.5 break-words text-base font-semibold">{value}</dd></div>)}</dl>
    {current.additions.map((one) => <p key={one.until} className="text-sm" data-testid="pay-now-acting">{t("standsIn", { whom: [one.actingFor?.name, one.actingFor?.position].filter(Boolean).join(", ") || "—", date: when.full(one.until) })}{one.pay ? <b className="ml-1">{one.pay.cents ? t("addition", { sum: say(one.pay) }) : t("noAddition")}</b> : null}</p>)}
    {tell ? <Notice tone={tell.tone} testId="pay-tell">{tell.text}</Notice> : null}
    {!terms.seesPay ? <p className="text-sm text-muted-foreground" data-testid="pay-hidden">{t("hidden")}</p> : terms.own && !terms.editable ? <p className="text-sm text-muted-foreground" data-testid="pay-own">{t("own")}</p> : null}

    {terms.editable && !draft && terms.firstPay.open ? first ? <div className="flex flex-wrap items-start gap-3 rounded-2xl bg-muted/50 p-4" data-testid="pay-first">
        <div className="flex-[1_1_10rem]"><FormField id="pay-pay" label={t("salaryNow", { currency: getCurrencySymbol(terms.currency) })} problem={at("pay")}><Input id="pay-pay" inputMode="decimal" autoFocus className={cn("min-h-12 rounded-xl text-base", at("pay") && PROBLEM_FIELD)} value={first.pay} disabled={busy} onChange={(event) => { setFirst({ ...first, pay: event.target.value }); setProblem(null) }} /></FormField></div>
        <div className="flex-[1_1_10rem]"><FormField id="pay-effectiveFrom" label={t("fromWhichDay")} problem={at("effectiveFrom")}><Input id="pay-effectiveFrom" type="date" max={terms.today} className={cn("min-h-12 rounded-xl text-base", at("effectiveFrom") && PROBLEM_FIELD)} value={first.from} disabled={busy} onChange={(event) => { setFirst({ ...first, from: event.target.value }); setProblem(null) }} /></FormField></div>
        <div className="flex gap-2 pt-7"><Button type="button" className="min-h-12 rounded-full px-6" disabled={busy} data-testid="pay-first-save" onClick={() => void saveFirst()}>{t("save")}</Button><Button type="button" variant="ghost" className="min-h-12 rounded-full" disabled={busy} onClick={() => setFirst(null)}>{t("back")}</Button></div></div>
      : <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-muted/50 px-4 py-3"><p className="min-w-0 flex-[1_1_16rem] text-sm">{t(current.pay ? "firstWrong" : "firstMissing")}</p>
        <Button type="button" variant="outline" className="min-h-11 rounded-full" data-testid="pay-first-open" onClick={() => { setProblem(null); setTell(null); setFirst({ pay: payField(current.pay?.cents ?? null), from: terms.firstPay.from ?? `${terms.today.slice(0, 8)}01` }) }}>{t(current.pay ? "correct" : "writeSalary")}</Button></div> : null}

    {terms.editable && !draft ? <div><h3 className="mb-3 text-base font-bold">{t("whatChanges")}</h3>
      <div className="grid gap-2.5 @[40rem]:grid-cols-3">{CHANGE_KINDS.map((kind) => {
        const shut = kind !== "acting" && line !== null
        return <button key={kind} type="button" disabled={shut || busy} data-testid={`pay-start-${kind}`} onClick={() => start(kind)} className="flex min-h-[5.5rem] items-center gap-3.5 rounded-2xl border-2 border-transparent bg-muted/60 p-3 text-left transition-colors hover:border-border hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
          <Picture name={CHANGE_PICTURE[kind]} /><span className="min-w-0"><b className="block leading-snug">{t(`kinds.${kind}.name`)}</b><span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{shut ? t("oneAtATime") : t(`kinds.${kind}.detail`)}</span></span></button> })}</div></div> : null}

    {draft && paper ? <section id="pay-form" className="rounded-3xl border-2 border-primary/40 p-4 sm:p-6" aria-label={t(`kinds.${draft.kind}.name`)} data-testid="pay-form">
      <div className="mb-5 flex flex-wrap items-center gap-3.5"><Picture name={CHANGE_PICTURE[draft.kind]} /><h3 className="min-w-0 flex-1 text-xl font-bold">{t(`kinds.${draft.kind}.name`)}</h3></div>
      <div className="grid gap-7 @[52rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <div className="min-w-0 space-y-4">
          {draft.kind === "transfer" ? <FormField id="pay-positionId" label={t("newPosition")} problem={at("positionId")} hint={choices.length ? null : <>{t("noPositions")} <Link href="/mtm/attendance/positions" prefetch={false} className="font-semibold underline">{t("openPositions")}</Link></>}>
            <select id="pay-positionId" className={cn(FIELD, at("positionId") && PROBLEM_FIELD)} value={draft.positionId} disabled={busy} data-testid="pay-positionId"
              onChange={(event) => { const next = terms.positions.find((one) => one.id === event.target.value); set({ positionId: event.target.value, ...(next?.pay ? { pay: payField(next.pay.cents) } : {}) }, "positionId") }}>
              <option value="">{t("choose")}</option>{choices.map((one) => <option key={one.id} value={one.id}>{[one.name, one.unit].filter(Boolean).join(" · ")} — {one.headcount > one.occupied ? t("vacant", { count: one.headcount - one.occupied }) : t("noVacancy")}</option>)}</select></FormField> : null}
          {place && place.headcount <= place.occupied ? <Notice tone="warn" testId="pay-no-vacancy">{t("noVacancyWarning", { headcount: place.headcount })}</Notice> : null}
          {draft.kind === "acting" ? <FormField id="pay-actingFor" label={t("actingFor")} problem={at("actingFor")}>
            <select id="pay-actingFor" className={cn(FIELD, at("actingFor") && PROBLEM_FIELD)} value={draft.actingFor} disabled={busy} data-testid="pay-actingFor" onChange={(event) => set({ actingFor: event.target.value }, "actingFor")}><option value="">{t("choose")}</option>
              <optgroup label={t("colleagues")}>{terms.colleagues.map((one) => <option key={one.id} value={`agent:${one.id}`}>{[one.name, one.position].filter(Boolean).join(" · ")}</option>)}</optgroup>
              {terms.positions.some((one) => one.headcount > one.occupied) ? <optgroup label={t("emptyPlaces")}>{terms.positions.filter((one) => one.headcount > one.occupied).map((one) => <option key={one.id} value={`position:${one.id}`}>{[one.name, one.unit].filter(Boolean).join(" · ")}</option>)}</optgroup> : null}</select></FormField> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            {draft.kind === "acting" ? <FormField id="pay-allowance" label={t("allowance", { currency: getCurrencySymbol(terms.currency) })} problem={at("allowance")} hint={t("allowanceHint")}><Input id="pay-allowance" inputMode="decimal" className={cn("min-h-12 rounded-xl text-base", at("allowance") && PROBLEM_FIELD)} value={draft.allowance} disabled={busy} onChange={(event) => set({ allowance: event.target.value }, "allowance")} /></FormField>
              : <FormField id="pay-pay" label={t("newSalary", { currency: getCurrencySymbol(terms.currency) })} problem={at("pay")} hint={current.pay ? t("nowIs", { sum: say(current.pay) }) : null}><Input id="pay-pay" inputMode="decimal" className={cn("min-h-12 rounded-xl text-base", at("pay") && PROBLEM_FIELD)} value={draft.pay} disabled={busy} onChange={(event) => set({ pay: event.target.value }, "pay")} /></FormField>}
            <FormField id="pay-effectiveFrom" label={t("fromWhichDay")} problem={at("effectiveFrom")}><Input id="pay-effectiveFrom" type="date" className={cn("min-h-12 rounded-xl text-base", at("effectiveFrom") && PROBLEM_FIELD)} value={draft.effectiveFrom} disabled={busy} onChange={(event) => set({ effectiveFrom: event.target.value }, "effectiveFrom")} /></FormField>
            {draft.kind === "acting" ? <FormField id="pay-effectiveTo" label={t("tillWhichDay")} problem={at("effectiveTo")}><Input id="pay-effectiveTo" type="date" min={draft.effectiveFrom} className={cn("min-h-12 rounded-xl text-base", at("effectiveTo") && PROBLEM_FIELD)} value={draft.effectiveTo} disabled={busy} onChange={(event) => set({ effectiveTo: event.target.value }, "effectiveTo")} /></FormField> : null}
          </div>
          <fieldset className="space-y-2"><legend className="text-sm font-semibold">{t("whoProposed")}</legend><div className="flex flex-wrap gap-2">{(["agreed", "company"] as const).map((one) => <button key={one} type="button" aria-pressed={draft.initiative === one} disabled={busy} data-testid={`pay-initiative-${one}`} onClick={() => set({ initiative: one }, "initiative")}
            className={cn("min-h-11 rounded-full border-2 px-5 text-sm font-semibold", draft.initiative === one ? "border-orange-600 text-orange-700 dark:text-orange-300" : "border-border hover:border-foreground/40")}>{t(`initiative.${one}`)}</button>)}</div></fieldset>
          {noticeTooShort(draft.initiative, draft.effectiveFrom, terms.today) ? <Notice tone="warn" testId="pay-notice">{t("monthNotice")}</Notice>
            : draft.kind === "transfer" ? <p className="text-sm text-muted-foreground">{t("consent")}</p> : null}
          <FormField id="pay-reason" label={t(draft.initiative === "company" ? "reason" : "reasonOptional")} problem={at("reason")}><Input id="pay-reason" maxLength={CHANGE_REASON_MAX} className={cn("min-h-12 rounded-xl text-base", at("reason") && PROBLEM_FIELD)} value={draft.reason} placeholder={t("reasonExample")} disabled={busy} onChange={(event) => set({ reason: event.target.value }, "reason")} /></FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="pay-number" label={t("orderNumber")} problem={at("number")}><Input id="pay-number" maxLength={CHANGE_NUMBER_MAX} className={cn("min-h-12 rounded-xl text-base", at("number") && PROBLEM_FIELD)} value={draft.number} disabled={busy} onChange={(event) => set({ number: event.target.value }, "number")} /></FormField>
            <FormField id="pay-issuedOn" label={t("orderDate")} problem={at("issuedOn")}><Input id="pay-issuedOn" type="date" className={cn("min-h-12 rounded-xl text-base", at("issuedOn") && PROBLEM_FIELD)} value={draft.issuedOn} disabled={busy} onChange={(event) => set({ issuedOn: event.target.value }, "issuedOn")} /></FormField>
          </div>
          <FormField id="pay-companySignerId" label={t("companySigner")} problem={at("companySignerId")}><select id="pay-companySignerId" className={cn(FIELD, at("companySignerId") && PROBLEM_FIELD)} value={draft.companySignerId} disabled={busy} onChange={(event) => set({ companySignerId: event.target.value }, "companySignerId")}><option value="">{t("choose")}</option>{terms.companySigners.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></FormField>
          {place?.instructionVersion ? <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5 accent-orange-600" checked={draft.withInstruction} disabled={busy} onChange={(event) => set({ withInstruction: event.target.checked })} data-testid="pay-with-instruction" />{t("withInstruction", { position: place.name })}</label> : null}
          {!terms.contract.number ? <p className="text-sm text-muted-foreground">{t("contractMissing")} <Link href={`/mtm/attendance/people/${encodeURIComponent(agentId)}?tab=contract`} prefetch={false} className="font-semibold underline">{t("openContract")}</Link></p> : null}
          {!terms.reachable ? <Notice tone="warn" testId="pay-unreachable">{t("unreachable")}</Notice> : null}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button type="button" className="min-h-12 rounded-full px-6" disabled={busy || !terms.reachable} data-testid="pay-submit" onClick={() => void submit("send")}><Send className="mr-2 h-4 w-4" aria-hidden="true" />{t(busy ? "sending" : "sendToSign")}</Button>
            <Button type="button" variant="outline" className="min-h-12 rounded-full px-5" disabled={busy} data-testid="pay-submit-paper" onClick={() => void submit("paper")}>{t("willSignOnPaper")}</Button>
            <Button type="button" variant="ghost" className="min-h-12 rounded-full" disabled={busy} data-testid="pay-back" onClick={() => { setDraft(null); setProblem(null) }}>{t("back")}</Button>
          </div>
          <p className="text-xs text-muted-foreground">{t("emas")}</p>
        </div>
        <div className="min-w-0 space-y-3"><PaperSheet text={paper} signers={{ company: 1, employee: 2 }} caption={t("paperCaption")} />
          <ul className="mb-0 mt-3 list-none space-y-1 p-0 text-sm" data-testid="pay-papers"><li>1. {t("papers.order")}</li><li>2. {t("papers.agreement")}</li>{place?.instructionVersion && draft.withInstruction ? <li>3. {t("papers.instruction", { position: place.name })}</li> : null}</ul>
          <div className="flex flex-wrap items-center gap-x-3"><Button type="button" variant="ghost" size="sm" className="min-h-10 rounded-full text-sm" disabled={busy} data-testid="pay-preview" onClick={() => void preview()}><FileText className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("previewAll")}</Button><span className="text-xs text-muted-foreground">{t("sample")}</span></div></div>
      </div></section> : null}

    {terms.changes.length ? <div><h3 className="text-base font-bold">{t("history")}</h3><ol className="m-0 list-none divide-y p-0" data-testid="pay-history">{terms.changes.map(changeLine)}</ol></div> : null}
  </div>
}
