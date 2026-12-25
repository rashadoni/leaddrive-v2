"use client"

/**
 * An employee's card → «Əmlak» (owner 2026-12-24, step 4 of docs/module-plans/hr-pay-and-orders.md — «Давай, шаг 4»): what
 * the company gave the person, one press to give one thing more, one press when it comes back, and the act both sign.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { FileText, Send, Trash2 } from "lucide-react"
import { MoreMenu } from "@/app/(dashboard)/mtm/settings/more-menu"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { DOCUMENTS_API as BASE, FIELD, Notice, Picture, documentProblemKey, useDay } from "@/components/mtm/attendance-document-parts"
import { FieldProblem, PROBLEM_FIELD, jumpToProblem } from "@/components/contracts/field-problem"
import { cn } from "@/lib/utils"
import { PROPERTY_NAME_MAX, PROPERTY_NOTE_MAX, PROPERTY_NUMBER_MAX, PROPERTY_USUAL } from "@/lib/mtm/employee-property"
import type { PropertyPage, PropertyRow } from "@/lib/mtm/employee-property-store"

type Tell = { tone: "ok" | "warn" | "error"; text: string } | null
type Draft = { name: string; number: string; note: string; issuedOn: string }

export function EmployeePropertyPanel({ agentId, name, onChanged }: { agentId: string; name: string; onChanged?: () => void }) {
  const t = useTranslations("personnelProperty"), d = useTranslations("personnelDocuments"), when = useDay(), base = `${BASE}/employees/${encodeURIComponent(agentId)}/property`
  const [page, setPage] = useState<PropertyPage | null>(null), [failed, setFailed] = useState(false), [draft, setDraft] = useState<Draft | null>(null), [act, setAct] = useState<string | null>(null)
  const [busy, setBusy] = useState(false), [tell, setTell] = useState<Tell>(null), [problem, setProblem] = useState<{ field: string; text: string } | null>(null), [past, setPast] = useState(false)
  const number = useRef<HTMLInputElement>(null)
  const load = useCallback(async () => {
    const answer = await askJson(base)
    if (answer.ok) { setPage(answer.data as PropertyPage); setFailed(false) } else setFailed(true)
  }, [base])
  useEffect(() => { void load() }, [load])

  const refuse = (body: { code?: string; problem?: string; detail?: { holder?: string } } | null) => {
    const [field, what] = (body?.problem ?? "").split(":")
    if (body?.code === "MTM_ATTENDANCE_PROPERTY_INVALID" && field && what) {
      const text = field === "number" && what === "taken" ? (body.detail?.holder ? t("problems.numberTakenBy", { name: body.detail.holder }) : t("problems.numberTaken")) : t.has(`problems.${field}.${what}`) ? t(`problems.${field}.${what}`) : t.has(`problems.any.${what}`) ? t(`problems.any.${what}`) : t("errors.failed")
      if (draft) { setProblem({ field, text }); window.setTimeout(() => jumpToProblem(`property-${field}`), 40) } else setTell({ tone: "error", text })
    } else setTell({ tone: "error", text: body?.code && t.has(`errors.${body.code}`) ? t(`errors.${body.code}`) : d(documentProblemKey(body?.code, body?.problem)) })
  }
  const post = async (url: string, body: unknown): Promise<unknown | null> => {
    if (busy) return null
    setBusy(true); setTell(null); setProblem(null)
    const answer = await askJson(url, "POST", body)
    setBusy(false)
    if (!answer.ok) { refuse(answer.body as Parameters<typeof refuse>[0]); return null }
    await load(); onChanged?.()
    return answer.data
  }
  const give = async () => {
    if (!draft) return
    if (!(await post(base, { items: [draft] }))) return
    // The next thing is often given at once: the form stays, on the same day.
    setTell({ tone: "ok", text: t("given", { thing: draft.name }) }); setDraft({ name: "", number: "", note: "", issuedOn: draft.issuedOn })
  }
  const change = async (row: PropertyRow, action: "return" | "keep" | "remove") => {
    if (action === "remove" && !window.confirm(t("removeAsk", { thing: row.name }))) return
    if (await post(`${base}/${encodeURIComponent(row.id)}`, { action })) setTell({ tone: "ok", text: t(action === "return" ? "cameBack" : action === "keep" ? "kept" : "removed", { thing: row.name }) })
  }
  const sendAct = async () => {
    const sent = await post(`${base}/act`, { companySignerId: act || null }) as { firstSigner?: string; delivery?: { whatsapp?: string | null; email?: string | null } | null } | null
    if (!sent) return
    const reached = sent.delivery?.whatsapp === "sent" || sent.delivery?.email === "sent"
    setAct(null); setTell({ tone: reached ? "ok" : "warn", text: d(reached ? "sentOk" : "sentNoDelivery", { name: sent.firstSigner ?? "" }) })
  }

  if (failed) return <Notice tone="error" testId="property-failed">{t("loadFailed")} <button type="button" className="font-semibold underline" onClick={() => void load()}>{t("retry")}</button></Notice>
  if (!page) return <p role="status" className="text-muted-foreground">{t("loading")}</p>
  const at = (field: string) => (problem?.field === field ? problem.text : null), set = (next: Partial<Draft>, field: string) => { setDraft((current) => (current ? { ...current, ...next } : current)); if (problem?.field === field) setProblem(null) }
  const usual = PROPERTY_USUAL.map((key) => t(`usual.${key}`)), names = [...new Set([...page.usedNames, ...usual])]
  const line = (row: PropertyRow) => <div className="min-w-0 flex-[1_1_16rem]"><p className="break-words font-semibold leading-snug">{row.name}{row.number ? <span className="font-normal text-muted-foreground"> · № {row.number}</span> : null}</p>
    <p className="break-words text-sm text-muted-foreground">{[row.returnedOn ? t("span", { from: when.full(row.issuedOn), to: when.full(row.returnedOn) }) : t("since", { date: when.full(row.issuedOn) }), row.note].filter(Boolean).join(" · ")}</p></div>
  return <div className="@container space-y-5" data-testid="employee-property">
    {tell ? <Notice tone={tell.tone} testId="property-tell">{tell.text}</Notice> : null}
    {!page.editable ? <Notice tone="warn">{t("own")}</Notice> : null}
    {page.held.length ? <ul className="m-0 list-none divide-y p-0" data-testid="property-held">{page.held.map((row) => <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3.5" data-testid="property-row">{line(row)}
      {page.editable ? <div className="flex items-center gap-2"><Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} data-testid="property-return" onClick={() => void change(row, "return")}>{t("returned")}</Button>
        <MoreMenu testId="property-more" className="[&>button]:min-h-11 [&>button]:px-4 max-sm:[&>span]:left-0 max-sm:[&>span]:right-auto" items={[{ key: "remove", label: t("mistake"), icon: <Trash2 className="h-4 w-4" />, onSelect: () => void change(row, "remove"), danger: true, testId: "property-remove" }]} /></div> : null}</li>)}</ul>
      : <p className="text-muted-foreground" data-testid="property-none">{t(page.returned.length ? "noneNow" : "none", { name })}</p>}
    {page.editable && draft ? <form className="space-y-4 rounded-2xl border-2 border-dashed border-border p-4" data-testid="property-form" onSubmit={(event) => { event.preventDefault(); void give() }}>
      <h3 className="text-lg font-bold">{t("whatGiven")}</h3>
      <div className="flex flex-wrap gap-2">{names.slice(0, 10).map((one) => <button key={one} type="button" aria-pressed={draft.name === one} disabled={busy} data-testid="property-usual" onClick={() => { set({ name: one }, "name"); number.current?.focus() }} className={cn("min-h-11 rounded-full border-2 px-4 text-sm font-semibold", draft.name === one ? "border-orange-600 text-orange-700 dark:text-orange-300" : "border-border hover:border-foreground/40")}>{one}</button>)}</div>
      <div className="grid items-start gap-4 @[34rem]:grid-cols-2">
        <div className="space-y-1.5"><label htmlFor="property-name" className="block text-sm font-semibold">{t("name")}</label><Input id="property-name" maxLength={PROPERTY_NAME_MAX} className={cn("min-h-12 rounded-xl text-base", at("name") && PROBLEM_FIELD)} placeholder={t("nameExample")} value={draft.name} disabled={busy} onChange={(event) => set({ name: event.target.value }, "name")} />{at("name") ? <FieldProblem text={at("name")!} /> : null}</div>
        <div className="space-y-1.5"><label htmlFor="property-number" className="block text-sm font-semibold">{t("number")} <span className="font-normal text-muted-foreground">· {t("optional")}</span></label><Input id="property-number" ref={number} maxLength={PROPERTY_NUMBER_MAX} className={cn("min-h-12 rounded-xl text-base", at("number") && PROBLEM_FIELD)} placeholder={t("numberExample")} value={draft.number} disabled={busy} onChange={(event) => set({ number: event.target.value }, "number")} />{at("number") ? <FieldProblem text={at("number")!} /> : null}</div>
        <div className="space-y-1.5"><label htmlFor="property-issuedOn" className="block text-sm font-semibold">{t("day")}</label><Input id="property-issuedOn" type="date" max={page.today} className={cn("min-h-12 rounded-xl text-base", at("issuedOn") && PROBLEM_FIELD)} value={draft.issuedOn} disabled={busy} onChange={(event) => set({ issuedOn: event.target.value }, "issuedOn")} />{at("issuedOn") ? <FieldProblem text={at("issuedOn")!} /> : null}</div>
        <div className="space-y-1.5"><label htmlFor="property-note" className="block text-sm font-semibold">{t("note")} <span className="font-normal text-muted-foreground">· {t("optional")}</span></label><Input id="property-note" maxLength={PROPERTY_NOTE_MAX} className={cn("min-h-12 rounded-xl text-base", at("note") && PROBLEM_FIELD)} placeholder={t("noteExample")} value={draft.note} disabled={busy} onChange={(event) => set({ note: event.target.value }, "note")} />{at("note") ? <FieldProblem text={at("note")!} /> : null}</div></div>
      <div className="flex flex-wrap gap-2"><Button type="submit" className="min-h-12 rounded-full px-6" disabled={busy} data-testid="property-give">{t(busy ? "saving" : "give")}</Button><Button type="button" variant="ghost" className="min-h-12 rounded-full px-4" disabled={busy} onClick={() => { setDraft(null); setProblem(null) }}>{t("done")}</Button></div></form> : null}
    {page.editable && act !== null ? <div className="space-y-3 rounded-2xl bg-muted/50 p-4" data-testid="property-act"><h3 className="text-lg font-bold">{t("actTitle")}</h3><p className="text-sm text-muted-foreground">{t("actHow", { count: page.held.length, name })}</p>
      <div className="flex flex-wrap items-end gap-3"><label className="min-w-0 flex-[1_1_16rem] space-y-1.5"><span className="block text-sm font-semibold">{t("actSigner")}</span><select className={FIELD} value={act} disabled={busy} data-testid="property-signer" onChange={(event) => setAct(event.target.value)}><option value="">{t("actAlone")}</option>{page.companySigners.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></label>
        <Button type="button" className="min-h-12 rounded-full px-6" disabled={busy || !page.reachable} data-testid="property-act-send" onClick={() => void sendAct()}><Send className="mr-2 h-4 w-4" aria-hidden="true" />{t("actSend")}</Button><Button type="button" variant="ghost" className="min-h-12 rounded-full" disabled={busy} onClick={() => setAct(null)}>{t("cancel")}</Button></div>
      {!page.reachable ? <Notice tone="warn">{d("errors.noContact")}</Notice> : null}<p className="text-xs text-muted-foreground">{d("templateSample")}</p></div> : null}
    {page.editable && !draft && act === null ? <div className="flex flex-wrap gap-2"><Button type="button" className="min-h-12 rounded-full px-6" data-testid="property-add" onClick={() => { setTell(null); setDraft({ name: "", number: "", note: "", issuedOn: page.today }) }}>{t("add")}</Button>
      {page.held.length ? <><Button type="button" variant="outline" className="min-h-12 rounded-full px-5" data-testid="property-act-open" onClick={() => { setTell(null); setAct("") }}>{t("actOpen")}</Button>
        <Button asChild variant="ghost" className="min-h-12 rounded-full px-4"><a href={`${base}/act`} target="_blank" rel="noreferrer"><FileText className="mr-2 h-4 w-4" aria-hidden="true" />{t("actLook")}</a></Button></> : null}</div> : null}
    {page.returned.length ? <div className="border-t pt-4"><Button type="button" variant="ghost" className="min-h-11 rounded-full px-4 text-sm" aria-expanded={past} data-testid="property-past" onClick={() => setPast(!past)}>{t(past ? "pastHide" : "pastShow", { count: page.returned.length })}</Button>
      {past ? <ul className="m-0 list-none divide-y p-0">{page.returned.map((row) => <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3.5" data-testid="property-past-row">{line(row)}{page.editable ? <Button type="button" variant="ghost" className="min-h-11 rounded-full" disabled={busy} onClick={() => void change(row, "keep")}>{t("undo")}</Button> : null}</li>)}</ul> : null}</div> : null}
  </div>
}
