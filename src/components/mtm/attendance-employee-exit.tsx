"use client"

/**
 * An employee's card → «İşdən çıxma» (owner 2026-12-24, step 2 of docs/module-plans/hr-pay-and-orders.md, mock
 * docs/mockups/personnel-pay — «Давай, шаг 2»): why the person leaves and the last working day; out of that — the order,
 * the sheet for the accountant and the handover list. The day after the last one the sign-in closes by itself.
 *
 * The order is on the screen while the form is being filled in: the same words the PDF will have
 * (src/lib/mtm/employment-exits.ts). A refusal is said at its field. What the person is paid is counted under «Son
 * haqq-hesab» of a written order (attendance-employee-settlement.tsx).
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Check, FileText, Plus, Send, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { FIELD, Notice, PaperSheet, Picture, documentProblemKey, useDay, type DocumentPicture } from "@/components/mtm/attendance-document-parts"
import { askJson, usePayText } from "@/components/mtm/attendance-employee-pay"
import { EmployeeSettlement } from "@/components/mtm/attendance-employee-settlement"
import { FieldProblem, PROBLEM_FIELD, jumpToProblem } from "@/components/contracts/field-problem"
import { cn } from "@/lib/utils"
import { addDateKeyDays } from "@/lib/mtm/mobile-week"
import { EXIT_ARTICLE_MAX, EXIT_GROUND_MAX, EXIT_ITEM_MAX, EXIT_NUMBER_MAX, EXIT_REASONS, exitOrderText, exitWarnings, groundRequired, noticeOf, serviceLength, type ExitReason } from "@/lib/mtm/employment-exits"
import type { ExitPage, ExitView } from "@/lib/mtm/employment-exits-store"

const API = "/api/v1/mtm/attendance/employees"
type Tell = { tone: "ok" | "warn" | "error"; text: string } | null
type Draft = { reason: ExitReason | null; lastDay: string; noticeOn: string; ground: string; article: string; list: string; number: string; issuedOn: string; companySignerId: string }
type Ask = { what: "paper" | "send" | "cancel" | "close"; value: string } | null
const usualSigner = (page: ExitPage) => (page.companySigners.find((one) => one.name.trim().toLowerCase() === page.company.director?.trim().toLowerCase()) ?? page.companySigners[0])?.id ?? ""

/** The section's words for how long the person has worked here. */
function useService() {
  const t = useTranslations("personnelExit")
  return useCallback((hiredOn: string, lastDay: string) => {
    const { years, months, days } = serviceLength(hiredOn, lastDay)
    return [years ? t("years", { count: years }) : null, months ? t("months", { count: months }) : null, !years && (days || !months) ? t("days", { count: days }) : null].filter(Boolean).join(" ")
  }, [t])
}
function useExitRefusal() {
  const t = useTranslations("personnelExit"), d = useTranslations("personnelDocuments")
  return useCallback((body: { code?: string; problem?: string } | null): { field: string | null; text: string } => {
    const code = body?.code ?? "", [field, what] = (body?.problem ?? "").split(":")
    if (code === "MTM_ATTENDANCE_EXIT_INVALID" && field && what) {
      const key = `problems.${field}.${what}`
      return { field, text: t.has(key) ? t(key) : t.has(`problems.any.${what}`) ? t(`problems.any.${what}`) : t("errors.failed") }
    }
    if (t.has(`errors.${code}`)) return { field: null, text: t(`errors.${code}`) }
    return { field: null, text: d(documentProblemKey(code, body?.problem)) }
  }, [d, t])
}

function FormField({ id, label, hint, problem, children }: { id: string; label: string; hint?: ReactNode; problem?: string | null; children: ReactNode }) {
  return <div className="min-w-0 space-y-1.5"><label htmlFor={id} className="block text-sm font-semibold">{label}</label>{children}
    {problem ? <FieldProblem text={problem} /> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}</div>
}

/** What the top of the card says about somebody who leaves or has left: the day, and what is still to be done. */
export function EmployeeExitBand({ agentId, revision, onOpen }: { agentId: string; revision: unknown; onOpen: () => void }) {
  const t = useTranslations("personnelExit"), when = useDay(), [exit, setExit] = useState<ExitView | null>(null)
  useEffect(() => {
    let gone = false
    void askJson(`${API}/${encodeURIComponent(agentId)}/exit`).then((answer) => { if (!gone) setExit(answer.ok ? (answer.data as ExitPage).exit ?? null : null) })
    return () => { gone = true }
  }, [agentId, revision])
  if (!exit) return null
  const done = exit.items.filter((one) => one.doneOn).length
  return <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-l-4 border-l-orange-500 px-4 py-3" data-testid="employee-exit-band">
    <p className="min-w-0 flex-[1_1_14rem]"><b className="block">{t(exit.state === "left" ? "bandLeft" : "bandAhead", { date: when.full(exit.lastDay) })}</b>
      <span className="text-sm text-muted-foreground">{[exit.signed ? null : t("bandUnsigned"), exit.items.length ? t("bandHandover", { done, total: exit.items.length }) : null].filter(Boolean).join(" · ")}</span></p>
    <Button type="button" variant="outline" className="min-h-11 rounded-full px-5" onClick={onOpen} data-testid="employee-exit-open">{t("bandOpen")}</Button>
  </div>
}

export function EmployeeExitPanel({ agentId, name, onChanged, onHireDate }: { agentId: string; name: string; /** The card may be closed now. */ onChanged?: () => void; onHireDate?: () => void }) {
  const t = useTranslations("personnelExit"), when = useDay(), refusal = useExitRefusal(), service = useService()
  const base = `${API}/${encodeURIComponent(agentId)}/exit`
  const [page, setPage] = useState<ExitPage | null>(null), [failed, setFailed] = useState(false), [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false), [tell, setTell] = useState<Tell>(null), [problem, setProblem] = useState<{ field: string; text: string } | null>(null), [ask, setAsk] = useState<Ask>(null), [added, setAdded] = useState("")

  const load = useCallback(async () => {
    const answer = await askJson(base)
    if (!answer.ok) { setFailed(true); return }
    const next = answer.data as ExitPage
    setPage(next); setFailed(false)
    // What was typed stays when the section is read again.
    setDraft((current) => current ?? { reason: null, lastDay: "", noticeOn: "", ground: "", article: "", list: next.items.join("\n"), number: next.nextNumber, issuedOn: next.today, companySignerId: usualSigner(next) })
  }, [base])
  useEffect(() => { void load() }, [load])

  const paper = useMemo(() => page && draft?.reason && page.hiredOn ? exitOrderText({
    reason: draft.reason, lastDay: draft.lastDay, noticeOn: draft.noticeOn || null, number: draft.number, issuedOn: draft.issuedOn,
    details: { employee: name, company: page.company, contract: page.contract, position: page.position, unit: page.unit, hiredOn: page.hiredOn, ground: draft.ground.trim(), article: draft.article.trim() },
  }) : null, [draft, name, page])

  if (failed) return <Notice tone="error" testId="exit-failed">{t("loadFailed")} <button type="button" className="font-semibold underline" onClick={() => void load()}>{t("retry")}</button></Notice>
  if (!page || !draft) return <p role="status" className="text-muted-foreground">{t("loading")}</p>

  const set = (next: Partial<Draft>, field?: string) => { setDraft((current) => (current ? { ...current, ...next } : current)); if (problem && (!field || problem.field === field)) setProblem(null) }
  const at = (field: string) => (problem?.field === field ? problem.text : null)
  const refuse = (body: Parameters<typeof refusal>[0]) => {
    const { field, text } = refusal(body)
    if (field) { setProblem({ field, text }); window.setTimeout(() => jumpToProblem(`exit-${field}`), 40) } else setTell({ tone: "error", text })
  }
  const choose = (reason: ExitReason) => {
    setTell(null)
    // A fixed-term contract names its own last day.
    set({ reason, noticeOn: noticeOf(reason) === noticeOf(draft.reason ?? reason) ? draft.noticeOn : "", ...(reason === "term" && !draft.lastDay && page.contract.endsOn ? { lastDay: page.contract.endsOn } : {}) })
  }
  const body = (how: "send" | "paper") => ({ ...draft, items: draft.list.split("\n"), how })
  const submit = async (how: "send" | "paper") => {
    if (busy) return
    setBusy(true); setTell(null); setProblem(null)
    const answer = await askJson(base, "POST", body(how))
    setBusy(false)
    if (!answer.ok) return refuse(answer.body)
    const sent = answer.data as { firstSigner: string | null; delivery: { whatsapp: string | null; email: string | null } | null }, reached = sent.delivery?.whatsapp === "sent" || sent.delivery?.email === "sent"
    setTell(how === "paper" ? { tone: "ok", text: t("written") } : { tone: reached ? "ok" : "warn", text: t(reached ? "sent" : "sentNoDelivery", { name: sent.firstSigner ?? "" }) })
    setDraft(null); await load(); onChanged?.()
    document.getElementById("employee-panel")?.scrollIntoView?.({ block: "start", behavior: "smooth" })
  }
  const preview = async () => {
    if (busy) return
    setBusy(true); setTell(null); setProblem(null)
    try {
      const response = await fetch(`${base}/preview`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body("paper")) })
      if (!response.ok) refuse(await response.json().catch(() => null))
      else window.open(URL.createObjectURL(await response.blob()), "_blank", "noopener")
    } catch { setTell({ tone: "error", text: t("errors.failed") }) } finally { setBusy(false) }
  }
  const act = async (exit: ExitView, sent: Record<string, unknown>, said: string | null) => {
    if (busy) return false
    setBusy(true); setTell(null)
    const answer = await askJson(`${base}/${encodeURIComponent(exit.id)}`, "POST", sent)
    setBusy(false)
    if (!answer.ok) { setTell({ tone: "error", text: refusal(answer.body).text }); return false }
    setAsk(null); if (said) setTell({ tone: "ok", text: said })
    await load(); onChanged?.()
    return true
  }

  const { exit } = page, cancelled = page.cancelled.length ? <div className="border-t pt-4 text-sm text-muted-foreground" data-testid="exit-cancelled"><b className="font-semibold">{t("earlier")}</b>
    <ul className="m-0 mt-1 list-none space-y-0.5 p-0">{page.cancelled.map((one) => <li key={one.id}>{t("earlierLine", { number: one.number, date: when.full(one.lastDay), reason: one.cancelReason ?? "" })}</li>)}</ul></div> : null
  const told = tell ? <Notice tone={tell.tone} testId="exit-tell">{tell.text}</Notice> : null
  if (exit) return <div className="@container space-y-6" data-testid="employee-exit" data-state={exit.state}>
    {told}<Written page={page} exit={exit} name={name} busy={busy} ask={ask} setAsk={setAsk} added={added} setAdded={setAdded} act={act} fileOf={(what) => `${base}/${encodeURIComponent(exit.id)}/file?what=${what}`} settlementUrl={`${base}/${encodeURIComponent(exit.id)}/settlement`} onSettled={() => void load()} service={service} />{cancelled}</div>
  if (page.dismissed) return <div className="space-y-4" data-testid="employee-exit" data-state="by-hand"><p className="text-base">{page.leftOn ? t("leftByHand", { date: when.full(page.leftOn) }) : t("leftUnknown")}</p>{cancelled}</div>
  if (!page.editable) return <p className="text-sm text-muted-foreground" data-testid="exit-own">{t("own")}</p>
  if (!page.hiredOn) return <div className="flex flex-wrap items-center gap-3" data-testid="exit-no-hire"><p className="min-w-0 flex-[1_1_16rem]">{t("hireMissing")}</p>{onHireDate ? <Button type="button" className="min-h-11 rounded-full px-5" onClick={onHireDate}>{t("writeHire")}</Button> : null}</div>

  const { reason } = draft, notice = reason ? noticeOf(reason) : null, warnings = reason && draft.lastDay ? exitWarnings(reason, draft.lastDay, page.today, page.absences) : []
  return <div className="@container space-y-6" data-testid="employee-exit" data-state="form">
    {told}
    <fieldset className="space-y-3"><legend className="mb-3 text-base font-bold">{t("why")}</legend>
      <div id="exit-reason" className="flex flex-wrap gap-2">{EXIT_REASONS.map((one) => <button key={one} type="button" aria-pressed={reason === one} disabled={busy} data-testid={`exit-reason-${one}`} onClick={() => choose(one)}
        className={cn("min-h-12 rounded-full border-2 px-5 text-[15px] font-semibold", reason === one ? "border-orange-600 text-orange-700 dark:text-orange-300" : "border-border hover:border-foreground/40")}>{t(`reasons.${one}.name`)}</button>)}</div>
      {at("reason") ? <FieldProblem text={at("reason")!} /> : null}
      {reason ? <p className="text-sm text-muted-foreground" data-testid="exit-hint">{t(`reasons.${reason}.hint`)}{reason === "breach" ? <> <Link href="/mtm/attendance/explanations" prefetch={false} className="font-semibold underline">{t("openExplanations")}</Link></> : null}</p> : null}</fieldset>
    {reason && paper ? <div className="grid gap-7 @[52rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <div className="min-w-0 space-y-4">
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <FormField id="exit-lastDay" label={t("lastDay")} problem={at("lastDay")} hint={reason === "term" && page.contract.endsOn ? t("contractEnds", { date: when.full(page.contract.endsOn) }) : t("lastDayHint")}><Input id="exit-lastDay" type="date" min={page.hiredOn} className={cn("min-h-12 rounded-xl text-base", at("lastDay") && PROBLEM_FIELD)} value={draft.lastDay} disabled={busy} onChange={(event) => set({ lastDay: event.target.value }, "lastDay")} /></FormField>
          {notice ? <FormField id="exit-noticeOn" label={t(notice === "request" ? "requestDay" : "warningDay")} problem={at("noticeOn")}><Input id="exit-noticeOn" type="date" max={page.today} className={cn("min-h-12 rounded-xl text-base", at("noticeOn") && PROBLEM_FIELD)} value={draft.noticeOn} disabled={busy} onChange={(event) => set({ noticeOn: event.target.value }, "noticeOn")} /></FormField> : null}
        </div>
        {warnings.map((one) => <Notice key={one} tone="warn" testId={`exit-warning-${one}`}>{t(`warnings.${one}`)}</Notice>)}
        <FormField id="exit-ground" label={t(groundRequired(reason) ? "ground" : "groundOptional")} problem={at("ground")}><Input id="exit-ground" maxLength={EXIT_GROUND_MAX} className={cn("min-h-12 rounded-xl text-base", at("ground") && PROBLEM_FIELD)} value={draft.ground} placeholder={t("groundExample")} disabled={busy} onChange={(event) => set({ ground: event.target.value }, "ground")} /></FormField>
        {page.property.length ? <div className="rounded-2xl bg-muted/60 px-4 py-3 text-sm" data-testid="exit-property"><p className="font-semibold">{t("property")}</p><p className="mt-0.5 break-words">{page.property.join("; ")}</p><p className="mt-0.5 text-muted-foreground">{t("propertyHint")}</p></div> : null}
        <FormField id="exit-items" label={t("list")} problem={at("items")} hint={t("listHint")}><Textarea id="exit-items" rows={Math.min(10, Math.max(4, draft.list.split("\n").length + 1))} className={cn("rounded-xl text-base leading-relaxed", at("items") && PROBLEM_FIELD)} value={draft.list} disabled={busy} onChange={(event) => set({ list: event.target.value }, "items")} /></FormField>
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <FormField id="exit-number" label={t("orderNumber")} problem={at("number")}><Input id="exit-number" maxLength={EXIT_NUMBER_MAX} className={cn("min-h-12 rounded-xl text-base", at("number") && PROBLEM_FIELD)} value={draft.number} disabled={busy} onChange={(event) => set({ number: event.target.value }, "number")} /></FormField>
          <FormField id="exit-issuedOn" label={t("orderDate")} problem={at("issuedOn")}><Input id="exit-issuedOn" type="date" className={cn("min-h-12 rounded-xl text-base", at("issuedOn") && PROBLEM_FIELD)} value={draft.issuedOn} disabled={busy} onChange={(event) => set({ issuedOn: event.target.value }, "issuedOn")} /></FormField>
          <FormField id="exit-companySignerId" label={t("companySigner")} problem={at("companySignerId")}><select id="exit-companySignerId" className={cn(FIELD, at("companySignerId") && PROBLEM_FIELD)} value={draft.companySignerId} disabled={busy} onChange={(event) => set({ companySignerId: event.target.value }, "companySignerId")}><option value="">{t("choose")}</option>{page.companySigners.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></FormField>
          <FormField id="exit-article" label={t("article")} problem={at("article")} hint={t("articleHint")}><Input id="exit-article" maxLength={EXIT_ARTICLE_MAX} className={cn("min-h-12 rounded-xl text-base", at("article") && PROBLEM_FIELD)} value={draft.article} disabled={busy} onChange={(event) => set({ article: event.target.value }, "article")} /></FormField>
        </div>
        {!page.contract.number ? <p className="text-sm text-muted-foreground">{t("contractMissing")} <Link href={`/mtm/attendance/people/${encodeURIComponent(agentId)}?tab=contract`} prefetch={false} className="font-semibold underline">{t("openContract")}</Link></p> : null}
        {page.crmUser ? <p className="text-sm text-muted-foreground" data-testid="exit-crm-before">{t("crmBefore")}</p> : null}
        {!page.reachable ? <Notice tone="warn" testId="exit-unreachable">{t("unreachable")}</Notice> : null}
        <div className="flex flex-wrap gap-2 pt-1">
          <Button type="button" className="min-h-12 rounded-full px-6" disabled={busy || !page.reachable} data-testid="exit-submit" onClick={() => void submit("send")}><Send className="mr-2 h-4 w-4" aria-hidden="true" />{t(busy ? "sending" : "submit")}</Button>
          <Button type="button" variant="outline" className="min-h-12 rounded-full px-5" disabled={busy} data-testid="exit-submit-paper" onClick={() => void submit("paper")}>{t("submitPaper")}</Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("emas")}</p>
      </div>
      <div className="min-w-0 space-y-3"><PaperSheet text={paper} signers={{ company: 1, employee: 2 }} caption={t("paperCaption")} />
        <div className="flex flex-wrap items-center gap-x-3"><Button type="button" variant="ghost" size="sm" className="min-h-10 rounded-full text-sm" disabled={busy} data-testid="exit-preview" onClick={() => void preview()}><FileText className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("preview")}</Button><span className="text-xs text-muted-foreground">{t("sample")}</span></div>
        <div className="border-t pt-3 text-sm" data-testid="exit-papers"><b className="font-semibold">{t("papersTitle")}</b><ul className="m-0 mt-1.5 list-none space-y-1.5 p-0">{(["order", "settlement", "handover"] as const).map((one) => <li key={one} className="flex items-center gap-2.5"><Picture name={one === "order" ? "exit" : one} className="h-8 w-8 rounded-xl" />{t(`papersList.${one}`)}</li>)}</ul></div></div>
    </div> : null}
    {cancelled}
  </div>
}

/** The order is written: the person's last days, the three papers and what is still to be done with each. */
function Written({ page, exit, name, busy, ask, setAsk, added, setAdded, act, fileOf, settlementUrl, onSettled, service }: {
  page: ExitPage; exit: ExitView; name: string; busy: boolean; ask: Ask; setAsk: (ask: Ask) => void; added: string; setAdded: (value: string) => void
  act: (exit: ExitView, sent: Record<string, unknown>, said: string | null) => Promise<boolean>; fileOf: (what: string) => string; settlementUrl: string; onSettled: () => void; service: (hiredOn: string, lastDay: string) => string
}) {
  const [counting, setCounting] = useState(false), pay = usePayText(), locale = useLocale(), leaveText = (days: number) => String(days).replace(".", locale === "en" ? "." : ",")
  const t = useTranslations("personnelExit"), when = useDay(), left = exit.state === "left", done = exit.items.filter((one) => one.doneOn).length, out = exit.document?.status === "waiting", mayAct = page.editable
  const facts: Array<[string, ReactNode]> = [[t("lastDay"), when.full(exit.lastDay)], [t("reason"), t(`reasons.${exit.reason}.name`)], [t("worked"), page.hiredOn ? service(page.hiredOn, exit.lastDay) : "—"],
    [t("leaveLeft"), page.leaveLeft === null ? <span className="font-normal text-muted-foreground">{t("leaveUnknown")}</span> : page.leaveLeft < 0 ? t("leaveAhead", { days: leaveText(-page.leaveLeft) }) : t("leaveDays", { days: leaveText(page.leaveLeft) })]]
  const orderState = exit.signed ? t(exit.signed === "paper" ? "order.signedPaper" : "order.signedCode", { date: exit.signedOn ? when.full(exit.signedOn) : "" }) : out ? t("order.waitingFor", { name: exit.document?.waitingFor ?? "" })
    : exit.document && exit.document.status !== "signed" && exit.document.status !== "waiting" ? t(`order.${exit.document.status}`) : t("order.unsigned")
  const row = (picture: DocumentPicture, title: string, detail: ReactNode, buttons: ReactNode, below?: ReactNode, testId?: string) => <li className="grid gap-3 py-5 @[44rem]:grid-cols-[minmax(0,1fr)_auto] @[44rem]:items-center" data-testid={testId}>
    <div className="flex min-w-0 items-start gap-3.5"><Picture name={picture} /><div className="min-w-0"><h3 className="text-base font-bold leading-snug">{title}</h3>{detail}</div></div>
    <div className="flex flex-wrap items-center gap-2 @[44rem]:justify-end">{buttons}</div>{below ? <div className="@[44rem]:col-span-2">{below}</div> : null}</li>
  const file = (what: string, label: string) => <Button asChild variant="outline" className="min-h-11 rounded-full"><a href={fileOf(what)} target="_blank" rel="noopener" data-testid={`exit-file-${what}`}><FileText className="mr-2 h-4 w-4" aria-hidden="true" />{label}</a></Button>
  const asking = ask ? <div className="flex flex-wrap items-end gap-3 rounded-2xl bg-muted/50 p-4" data-testid={`exit-ask-${ask.what}`}>
    <div className="min-w-0 flex-[1_1_16rem] space-y-1.5">{ask.what === "close" ? <p className="py-2 font-semibold">{t("closeNowAsk", { name })}</p> : <><label htmlFor="exit-ask" className="block text-sm font-semibold">{t(ask.what === "paper" ? "whenSigned" : ask.what === "cancel" ? "whyCancel" : "companySigner")}</label>
      {ask.what === "send" ? <select id="exit-ask" className={FIELD} value={ask.value} disabled={busy} onChange={(event) => setAsk({ ...ask, value: event.target.value })}>{page.companySigners.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>
        : <Input id="exit-ask" type={ask.what === "paper" ? "date" : "text"} max={ask.what === "paper" ? page.today : undefined} maxLength={300} className="min-h-12 rounded-xl text-base" value={ask.value} disabled={busy} onChange={(event) => setAsk({ ...ask, value: event.target.value })} />}</>}</div>
    <Button type="button" className="min-h-12 rounded-full px-6" variant={ask.what === "cancel" || ask.what === "close" ? "destructive" : "default"} disabled={busy || (ask.what !== "close" && !ask.value.trim())} data-testid="exit-ask-yes"
      onClick={() => void act(exit, ask.what === "paper" ? { action: "paper", signedOn: ask.value } : ask.what === "send" ? { action: "send", companySignerId: ask.value } : ask.what === "cancel" ? { action: "cancel", reason: ask.value } : { action: "close" }, t(ask.what === "paper" ? "signedDone" : ask.what === "send" ? "sentAgain" : ask.what === "cancel" ? "cancelled" : "closeNowDone"))}>
      {t(ask.what === "paper" ? "signedOnPaper" : ask.what === "send" ? "send" : ask.what === "cancel" ? "cancelOrder" : "closeNow")}</Button>
    <Button type="button" variant="ghost" className="min-h-12 rounded-full" disabled={busy} onClick={() => setAsk(null)}>{t("back")}</Button></div> : null
  const line = async (sent: Record<string, unknown>) => act(exit, { action: "handover", ...sent }, null)

  return <>
    <div><h3 className="text-lg font-bold" data-testid="exit-head">{t(left ? "headLeft" : "headAhead", { date: when.full(exit.lastDay) })}</h3>
      <p className="mt-1 text-sm text-muted-foreground" data-testid="exit-closing">{left ? t("closed") : t("closesOn", { date: when.full(addDateKeyDays(exit.lastDay, 1)) })}</p></div>
    {left && page.crmUser ? <Notice tone="warn" testId="exit-crm-after">{t("crmAfter")}</Notice> : null}
    <dl className="grid gap-x-7 gap-y-4 @[30rem]:grid-cols-2 @[52rem]:grid-cols-4">{facts.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-sm text-muted-foreground">{label}</dt><dd className="m-0 mt-0.5 break-words text-base font-semibold">{value}</dd></div>)}</dl>
    <ul className="m-0 list-none divide-y border-y p-0">
      {row("exit", t("order.title"), <><p className="text-sm text-muted-foreground">{t("order.number", { number: exit.number, date: when.full(exit.issuedOn) })}</p><p className={cn("mt-0.5 break-words text-sm font-semibold", exit.signed ? "text-emerald-700 dark:text-emerald-400" : "text-orange-700 dark:text-orange-300")} data-testid="exit-order-state">{orderState}</p></>, <>
        {file("order", t("open"))}
        {mayAct && !exit.signed && !out ? <Button type="button" className="min-h-11 rounded-full" disabled={busy || !page.reachable} data-testid="exit-send" onClick={() => setAsk({ what: "send", value: usualSigner(page) })}>{t("send")}</Button> : null}
        {mayAct && !exit.signed ? <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} data-testid="exit-paper" onClick={() => setAsk({ what: "paper", value: page.today })}>{t("signedOnPaper")}</Button> : null}</>, ask?.what === "paper" || ask?.what === "send" ? asking : null, "exit-order")}
      {row("settlement", t("settlement.title"), <><p className="text-sm text-muted-foreground">{t(page.seesPay ? "settlement.detail" : "settlement.detailHidden")}</p>
        {exit.settled ? <p className="mt-0.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400" data-testid="exit-settled">{exit.settled.net ? t("settlement.counted", { sum: pay(exit.settled.net), date: when.plain(exit.settled.on) }) : t("settlement.countedHidden", { date: when.plain(exit.settled.on) })}</p> : null}</>, <>
        {page.seesPay && mayAct ? <Button type="button" variant={counting || exit.settled ? "outline" : "default"} className="min-h-11 rounded-full" aria-expanded={counting} data-testid="exit-count" onClick={() => setCounting(!counting)}>{t(counting ? "settlement.close" : exit.settled ? "settlement.view" : "settlement.count")}</Button> : null}
        {file("settlement", t("print"))}</>, counting ? <EmployeeSettlement url={settlementUrl} printUrl={fileOf("settlement")} onSaved={onSettled} /> : null, "exit-settlement")}
      {row("handover", t("handover.title"), <p className="text-sm text-muted-foreground" data-testid="exit-handover-count">{exit.items.length ? t("handover.count", { done, total: exit.items.length }) : t("handover.empty")}</p>, file("handover", t("print")), <div className="space-y-1 @[44rem]:pl-[3.875rem]">
        {exit.items.map((item) => <div key={item.id} className="flex min-h-12 items-center gap-3" data-testid="exit-item">
          <button type="button" role="checkbox" aria-checked={Boolean(item.doneOn)} aria-label={item.text} disabled={busy || !mayAct} onClick={() => void line({ itemId: item.id, done: !item.doneOn })} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-lg border-2", item.doneOn ? "border-emerald-600 bg-emerald-600 text-white" : "border-muted-foreground/50")} aria-hidden="true">{item.doneOn ? <Check className="h-4 w-4" strokeWidth={3.5} /> : null}</span>
            <span className="min-w-0"><span className="block break-words">{item.text}</span>{item.doneOn ? <span className="block text-sm text-muted-foreground">{t("handover.doneBy", { name: item.doneBy ?? "", date: when.plain(item.doneOn) })}</span> : null}</span></button>
          {mayAct && !item.doneOn && !item.propertyId ? <Button type="button" variant="ghost" className="h-11 w-11 shrink-0 rounded-full p-0 text-muted-foreground" aria-label={t("handover.remove", { item: item.text })} disabled={busy} onClick={() => void line({ remove: item.id })}><X className="h-4 w-4" aria-hidden="true" /></Button> : null}</div>)}
        {mayAct ? <form className="flex flex-wrap gap-2 pt-2" onSubmit={(event) => { event.preventDefault(); if (added.trim()) void line({ add: added }).then((ok) => { if (ok) setAdded("") }) }}>
          <Input aria-label={t("handover.addPlaceholder")} placeholder={t("handover.addPlaceholder")} maxLength={EXIT_ITEM_MAX} className="min-h-11 flex-[1_1_14rem] rounded-xl" value={added} disabled={busy} onChange={(event) => setAdded(event.target.value)} data-testid="exit-add" />
          <Button type="submit" variant="outline" className="min-h-11 rounded-full" disabled={busy || !added.trim()} data-testid="exit-add-yes"><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("handover.add")}</Button></form> : null}</div>, "exit-handover")}
    </ul>
    {ask?.what === "cancel" || ask?.what === "close" ? asking : mayAct && !left ? <div className="flex flex-wrap gap-2">
      {exit.lastDay === page.today ? <Button type="button" className="min-h-11 rounded-full px-5" disabled={busy} data-testid="exit-close" onClick={() => setAsk({ what: "close", value: "" })}>{t("closeNow")}</Button> : null}
      <Button type="button" variant="ghost" className="min-h-11 rounded-full px-4 text-rose-700 dark:text-rose-300" disabled={busy} data-testid="exit-cancel" onClick={() => setAsk({ what: "cancel", value: "" })}>{t("stays")}</Button></div> : null}
    {left ? null : <p className="text-xs text-muted-foreground">{t("emas")}</p>}
  </>
}
