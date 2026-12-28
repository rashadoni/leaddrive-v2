"use client"

/**
 * Personnel → «Əmək haqqı» → one person: the receipt line by line, each with how it came out, what was answered about them,
 * and two things to write — the lines of this month by hand, and what stands from month to month (the account, the relief,
 * alimony). Counted by the same functions the server freezes the slip by (src/lib/mtm/payroll.ts).
 */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { DOCUMENTS_API as BASE, Face, FIELD, Notice } from "@/components/mtm/attendance-document-parts"
import { FieldProblem, PROBLEM_FIELD, jumpToProblem } from "@/components/contracts/field-problem"
import { usePayslipWords } from "@/components/mtm/payslip-words"
import { getCurrencySymbol } from "@/lib/currency"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { cn } from "@/lib/utils"
import { payField } from "@/lib/mtm/positions"
import { STATUS_RELIEFS } from "@/lib/mtm/payroll-rules"
import { HELD_KINDS, PAYROLL_HELD_MAX, PAYROLL_LINES_MAX, PAYROLL_NAME_MAX, questionsOf, TAX_LINES, WITHHELD, type PayrollAnswers, type PayrollLine, type PayrollQuestion, type PayrollSection, type QuestionKind } from "@/lib/mtm/payroll"
import type { PayrollPage, PayrollPersonView } from "@/lib/mtm/payroll-store"

export const PAYROLL_API = `${BASE}/payroll`
/** A refusal: at a field of the form, or a line under it. */
export function usePayrollRefusal() {
  const t = useTranslations("personnelPayroll")
  return (body: { code?: string; problem?: string } | null): { field: string | null; text: string } => {
    const code = body?.code ?? "", at = (body?.problem ?? "").lastIndexOf(":"), field = (body?.problem ?? "").slice(0, Math.max(0, at)), what = (body?.problem ?? "").slice(at + 1)
    if (code === "MTM_ATTENDANCE_PAYROLL_INVALID" && field) {
      const own = `problems.${field.replace(/\.\d+\./, ".").replaceAll(".", "_")}.${what}`, any = `problems.any.${what}`
      return { field, text: t.has(own) ? t(own) : t.has(any) ? t(any) : t("errors.failed") }
    }
    const own = `errors.${code.replace("MTM_ATTENDANCE_", "")}`
    return { field: null, text: t.has(own) ? t(own) : t("errors.failed") }
  }
}
const idOf = (field: string) => `payroll-${field.replaceAll(".", "-")}`

/** The lines of a slip under their headings, and what is left at the end. */
export function PayslipLines({ lines, currency, under }: { lines: readonly PayrollLine[]; currency: string; under?: (line: PayrollLine) => ReactNode }) {
  const p = useTranslations("payslip"), words = usePayslipWords()
  const part = (sections: readonly PayrollSection[], title: string, sign: string) => {
    const own = lines.filter((one) => sections.includes(one.section))
    return own.length ? <section className="mt-4"><h4 className="text-sm font-semibold text-muted-foreground">{title}</h4>
      <ul className="m-0 list-none divide-y p-0">{own.map((line) => { const how = words.how(line, currency); return <li key={line.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 py-2.5" data-testid={`payroll-line-${line.key.split(".")[0]}`}>
        <span className="break-words font-semibold leading-snug">{words.name(line)}</span><span className="whitespace-nowrap font-bold tabular-nums">{line.cents < 0 ? "−" : sign}{words.sum(Math.abs(line.cents))}</span>
        {how ? <span className="col-span-2 whitespace-pre-line text-sm leading-snug text-muted-foreground">{how}</span> : null}{under?.(line)}</li> })}</ul></section> : null
  }
  return <>{part(["paid"], p("paid"), "")}{part(["withheld", "held"], p("withheld"), "−")}{part(["given"], p("given"), "−")}{part(["adjust"], p("adjust"), "+")}</>
}

type Row = { name: string; cents: string; withheld: (typeof WITHHELD)[number] }
type LinesDraft = { extra: Row[]; off: Row[]; given: Row[]; hand: Record<string, string>; trip: string }
const rowsOf = (list: ReadonlyArray<{ name: string; cents: number; withheld?: Row["withheld"] }> | undefined): Row[] => (list ?? []).map((one) => ({ name: one.name, cents: payField(one.cents), withheld: one.withheld ?? "all" }))

/** The lines somebody writes on this month's slip: a payment, a deduction, money given already; a tax or a trip by hand. */
function LinesForm({ month, view, own, onDone, onCancel }: { month: string; view: PayrollPersonView; /** The CRM counts the taxes. */ own: boolean; onDone: (said: string) => Promise<void>; onCancel: () => void }) {
  const t = useTranslations("personnelPayroll"), p = useTranslations("payslip"), refusal = usePayrollRefusal(), { answers, facts } = view
  const [draft, setDraft] = useState<LinesDraft>(() => ({ extra: rowsOf(answers.extra), off: rowsOf(answers.off), given: rowsOf(answers.given), hand: Object.fromEntries(TAX_LINES.map((one) => [one, payField(answers.hand?.[one] ?? null)])), trip: facts?.trip && answers.trip?.of === facts.trip.days ? payField(answers.trip.cents) : "" }))
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ field: string | null; text: string } | null>(null), [taxes, setTaxes] = useState(TAX_LINES.some((one) => answers.hand?.[one] !== undefined))
  const symbol = getCurrencySymbol(view.currency), at = (field: string) => (problem?.field === field ? problem.text : null)
  const save = async () => {
    setBusy(true); setProblem(null)
    const answer = await askJson(`${PAYROLL_API}/people/${encodeURIComponent(view.id)}`, "PUT", { month, lines: { ...draft, hand: taxes || !own ? draft.hand : {} } })
    if (answer.ok) { await onDone(t("lines.saved")); return }
    const said = refusal(answer.body)
    setBusy(false); setProblem(said)
    if (said.field) window.setTimeout(() => jumpToProblem(idOf(said.field!)), 40)
  }
  const sumField = (field: string, label: string, value: string, change: (value: string) => void, placeholder?: string) => <div className="min-w-0 space-y-1"><label htmlFor={idOf(field)} className="block text-sm font-semibold">{label}</label>
    <div className="relative"><Input id={idOf(field)} inputMode="decimal" placeholder={placeholder} className={cn("min-h-12 rounded-xl pr-12 text-base", at(field) && PROBLEM_FIELD)} value={value} disabled={busy} onChange={(event) => change(event.target.value)} /><span className="pointer-events-none absolute inset-y-0 right-3.5 grid place-items-center text-sm text-muted-foreground" aria-hidden="true">{symbol}</span></div>
    {at(field) ? <FieldProblem text={at(field)!} /> : null}</div>
  const list = (kind: "extra" | "off" | "given") => {
    const change = (index: number, next: Partial<Row>) => setDraft((current) => ({ ...current, [kind]: current[kind].map((one, at) => (at === index ? { ...one, ...next } : one)) }))
    return <div className="space-y-2.5">{draft[kind].map((one, index) => { const name = `${kind}.${index}.name`, cents = `${kind}.${index}.cents`; return <div key={index} className="rounded-2xl border p-3" data-testid={`payroll-row-${kind}`}><div className="flex items-start gap-2">
      <div className="grid min-w-0 flex-1 gap-2 @[26rem]:grid-cols-[minmax(0,1fr)_8.5rem]">
        <div className="min-w-0"><Input id={idOf(name)} aria-label={t("lines.name")} placeholder={t(`lines.example.${kind}`)} maxLength={PAYROLL_NAME_MAX} className={cn("min-h-11 rounded-xl text-base", at(name) && PROBLEM_FIELD)} value={one.name} disabled={busy} onChange={(event) => change(index, { name: event.target.value })} />{at(name) ? <FieldProblem text={at(name)!} /> : null}</div>
        <div className="min-w-0"><Input id={idOf(cents)} aria-label={t("lines.sum")} placeholder={t("lines.sum")} inputMode="decimal" className={cn("min-h-11 rounded-xl text-base", at(cents) && PROBLEM_FIELD)} value={one.cents} disabled={busy} onChange={(event) => change(index, { cents: event.target.value })} />{at(cents) ? <FieldProblem text={at(cents)!} /> : null}</div></div>
      <Button type="button" variant="ghost" className="h-11 w-11 shrink-0 rounded-full p-0 text-muted-foreground" aria-label={t("lines.remove", { name: one.name || t("lines.sum") })} disabled={busy} onClick={() => setDraft((current) => ({ ...current, [kind]: current[kind].filter((_, at) => at !== index) }))}><X className="h-4 w-4" aria-hidden="true" /></Button></div>
      {kind === "extra" ? <select aria-label={t("lines.taxed")} className={cn(FIELD, "mt-2 min-h-11 text-[15px]")} value={one.withheld} disabled={busy} onChange={(event) => change(index, { withheld: event.target.value as Row["withheld"] })}>{WITHHELD.map((value) => <option key={value} value={value}>{t(`lines.withheld.${value}`)}</option>)}</select> : null}</div> })}</div>
  }
  const add = (kind: "extra" | "off" | "given") => <Button key={kind} type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy || draft[kind].length >= PAYROLL_LINES_MAX} data-testid={`payroll-add-${kind}`} onClick={() => setDraft((current) => ({ ...current, [kind]: [...current[kind], { name: "", cents: "", withheld: "all" }] }))}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{t(`lines.add.${kind}`)}</Button>
  return <form className="mt-5 space-y-4 border-t pt-5" data-testid="payroll-lines-form" onSubmit={(event) => { event.preventDefault(); void save() }}>
    <h4 className="text-lg font-bold">{t("lines.title")}</h4>
    {(["extra", "off", "given"] as const).map((kind) => (draft[kind].length ? <div key={kind} className="space-y-2"><p className="text-sm font-semibold">{t(`lines.heading.${kind}`)}</p>{list(kind)}</div> : null))}
    <div className="flex flex-wrap gap-2">{(["extra", "off", "given"] as const).map(add)}</div>
    {facts?.trip ? sumField("trip", t("lines.trip"), draft.trip, (trip) => setDraft((current) => ({ ...current, trip })), t("lines.counted")) : null}
    {taxes || !own ? <div className="space-y-2"><p className="text-sm font-semibold">{t("lines.taxesTitle")}</p><div className="grid gap-3 @[26rem]:grid-cols-2">{TAX_LINES.map((one) => <div key={one}>{sumField(`hand.${one}`, p(`lines.${one}`), draft.hand[one] ?? "", (value) => setDraft((current) => ({ ...current, hand: { ...current.hand, [one]: value } })), own ? t("lines.counted") : undefined)}</div>)}</div></div>
      : <button type="button" className="min-h-10 text-sm font-semibold text-orange-700 underline-offset-4 hover:underline dark:text-orange-300" onClick={() => setTaxes(true)} data-testid="payroll-taxes-by-hand">{t("lines.taxesByHand")}</button>}
    {problem && !problem.field ? <Notice tone="error">{problem.text}</Notice> : null}
    <div className="flex flex-wrap gap-2"><Button type="submit" className="min-h-12 rounded-full px-6" disabled={busy} data-testid="payroll-lines-save">{t(busy ? "saving" : "save")}</Button><Button type="button" variant="ghost" className="min-h-12 rounded-full" disabled={busy} onClick={onCancel}>{t("cancel")}</Button></div>
  </form>
}

/** What stands for a person from month to month: where the money goes, the relief, what is held back every time. */
function StandingForm({ view, onDone, onCancel }: { view: PayrollPersonView; onDone: (said: string) => Promise<void>; onCancel: () => void }) {
  const t = useTranslations("personnelPayroll"), refusal = usePayrollRefusal(), { standing } = view, symbol = getCurrencySymbol(view.currency)
  const [draft, setDraft] = useState(() => ({ mainJob: standing.mainJob, relief: { status: standing.relief.status as number | null, dependents: standing.relief.dependents, until: standing.relief.until ?? "" }, account: standing.account ?? "", bank: standing.bank ?? "",
    held: standing.held.map((one) => ({ id: one.id as string | undefined, kind: one.kind as string, name: one.name, percent: one.percent === null ? "" : String(one.percent).replace(".", ","), cents: payField(one.cents) })) }))
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ field: string | null; text: string } | null>(null), at = (field: string) => (problem?.field === field ? problem.text : null)
  const save = async () => {
    setBusy(true); setProblem(null)
    const answer = await askJson(`${PAYROLL_API}/people/${encodeURIComponent(view.id)}`, "PUT", { standing: { ...draft, relief: { ...draft.relief, until: draft.relief.until || null } } })
    if (answer.ok) { await onDone(t("standing.saved")); return }
    const said = refusal(answer.body)
    setBusy(false); setProblem(said)
    if (said.field) window.setTimeout(() => jumpToProblem(idOf(said.field!)), 40)
  }
  const field = (name: string, label: string, value: string, change: (value: string) => void, options: { type?: string; hint?: string; suffix?: string; placeholder?: string } = {}) => <div className="min-w-0 space-y-1"><label htmlFor={idOf(name)} className="block text-sm font-semibold">{label}</label>
    <div className="relative"><Input id={idOf(name)} type={options.type ?? "text"} inputMode={options.suffix ? "decimal" : undefined} autoComplete={NO_AUTOFILL} placeholder={options.placeholder} className={cn("min-h-12 rounded-xl text-base", options.suffix && "pr-12", at(name) && PROBLEM_FIELD)} value={value} disabled={busy} onChange={(event) => change(event.target.value)} />{options.suffix ? <span className="pointer-events-none absolute inset-y-0 right-3.5 grid place-items-center text-sm text-muted-foreground" aria-hidden="true">{options.suffix}</span> : null}</div>
    {at(name) ? <FieldProblem text={at(name)!} /> : options.hint ? <p className="text-xs text-muted-foreground">{options.hint}</p> : null}</div>
  const check = (label: string, value: boolean, change: (value: boolean) => void, testId: string) => <label className="flex min-h-11 items-start gap-2.5 text-[15px]"><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-orange-600" checked={value} disabled={busy} data-testid={testId} onChange={(event) => change(event.target.checked)} /><span>{label}</span></label>
  const change = (index: number, next: Partial<(typeof draft.held)[number]>) => setDraft((current) => ({ ...current, held: current.held.map((one, at) => (at === index ? { ...one, ...next } : one)) }))
  return <form className="mt-5 space-y-6 border-t pt-5" data-testid="payroll-standing-form" onSubmit={(event) => { event.preventDefault(); void save() }}>
    <h4 className="text-lg font-bold">{t("standing.title")}</h4>
    <div className="space-y-3">{field("account", t("standing.account"), draft.account, (account) => setDraft((current) => ({ ...current, account })), { hint: t("standing.accountHint"), placeholder: "AZ…" })}{field("bank", t("standing.bank"), draft.bank, (bank) => setDraft((current) => ({ ...current, bank })))}</div>
    <div className="space-y-2.5"><p className="font-bold">{t("standing.reliefTitle")}</p>
      {check(t("standing.mainJob"), draft.mainJob, (mainJob) => setDraft((current) => ({ ...current, mainJob })), "payroll-main-job")}
      {draft.mainJob ? <><div className="space-y-1"><label htmlFor="payroll-relief" className="block text-sm font-semibold">{t("standing.relief")}</label><select id="payroll-relief" className={FIELD} value={draft.relief.status ?? ""} disabled={busy} onChange={(event) => setDraft((current) => ({ ...current, relief: { ...current.relief, status: event.target.value ? Number(event.target.value) : null } }))}><option value="">{t("standing.reliefNone")}</option>{[...STATUS_RELIEFS].reverse().map((one) => <option key={one} value={one}>{t("standing.reliefOf", { sum: one })}</option>)}</select><p className="text-xs text-muted-foreground">{t("standing.reliefHint")}</p></div>
        {check(t("standing.dependents"), draft.relief.dependents, (dependents) => setDraft((current) => ({ ...current, relief: { ...current.relief, dependents } })), "payroll-dependents")}
        {draft.relief.status || draft.relief.dependents ? field("until", t("standing.until"), draft.relief.until, (until) => setDraft((current) => ({ ...current, relief: { ...current.relief, until } })), { type: "date", hint: t("standing.untilHint") }) : null}</> : null}</div>
    <div className="space-y-2.5"><p className="font-bold">{t("standing.heldTitle")}</p>
      {draft.held.map((one, index) => { const alimony = one.kind === "alimony"; return <div key={one.id ?? `new-${index}`} className="space-y-3 rounded-2xl border p-3" data-testid="payroll-held"><div className="flex items-start gap-2"><select aria-label={t("standing.heldKind")} className={cn(FIELD, "min-h-11")} value={one.kind} disabled={busy} onChange={(event) => change(index, { kind: event.target.value, percent: event.target.value === "alimony" ? one.percent : "", ...(HELD_KINDS.some((kind) => t(`standing.held.${kind}`) === one.name) || !one.name ? { name: t(`standing.held.${event.target.value as "alimony"}`) } : {}) })}>{HELD_KINDS.map((kind) => <option key={kind} value={kind}>{t(`standing.held.${kind}`)}</option>)}</select>
        <Button type="button" variant="ghost" className="h-11 w-11 shrink-0 rounded-full p-0 text-muted-foreground" aria-label={t("lines.remove", { name: one.name })} disabled={busy} onClick={() => setDraft((current) => ({ ...current, held: current.held.filter((_, at) => at !== index) }))}><X className="h-4 w-4" aria-hidden="true" /></Button></div>
        {field(`held.${index}.name`, t("standing.heldName"), one.name, (name) => change(index, { name }))}
        <div className="grid gap-3 @[26rem]:grid-cols-2">{alimony ? field(`held.${index}.percent`, t("standing.percent"), one.percent, (percent) => change(index, { percent, cents: "" }), { suffix: "%" }) : null}{field(`held.${index}.cents`, t(alimony ? "standing.orSum" : "standing.sum"), one.cents, (cents) => change(index, { cents, ...(cents ? { percent: "" } : {}) }), { suffix: symbol })}</div>
        <p className="text-xs text-muted-foreground">{t(one.percent.trim() || one.cents.trim() ? "standing.heldEvery" : "standing.heldAsk")}</p></div> })}
      <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy || draft.held.length >= PAYROLL_HELD_MAX} data-testid="payroll-add-held" onClick={() => setDraft((current) => ({ ...current, held: [...current.held, { id: undefined, kind: "alimony", name: t("standing.held.alimony"), percent: "", cents: "" }] }))}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("standing.addHeld")}</Button></div>
    {problem && !problem.field ? <Notice tone="error">{problem.text}</Notice> : null}
    <div className="flex flex-wrap gap-2"><Button type="submit" className="min-h-12 rounded-full px-6" disabled={busy} data-testid="payroll-standing-save">{t(busy ? "saving" : "save")}</Button><Button type="button" variant="ghost" className="min-h-12 rounded-full" disabled={busy} onClick={onCancel}>{t("cancel")}</Button></div>
  </form>
}

/**
 * What was answered about this person, for whoever changes their mind: a question answered stands here with its answer. In
 * an approved month — by what is known now, the unanswered among them: the answer makes the difference, not the slip.
 */
function answeredOf(view: Pick<PayrollPersonView, "facts" | "answers" | "questions">, own: boolean, late: boolean): Array<PayrollQuestion & { said: string }> {
  const { answers, facts } = view
  if (!facts) return []
  const waits = new Set(view.questions.map((one) => `${one.kind}:${one.heldId ?? ""}`))
  return questionsOf(facts, {}, own).filter((one) => one.kind !== "salary" && one.kind !== "taxes").flatMap((one) => {
    if (waits.has(`${one.kind}:${one.heldId ?? ""}`)) return late ? [{ ...one, said: "waits" }] : []
    if (one.kind === "held") return [{ ...one, said: "sum" }]
    const given = answers[one.kind as Exclude<QuestionKind, "salary" | "taxes" | "held">] as PayrollAnswers["sick"] & { paid?: boolean; given?: number | null } | undefined
    if (!given) return []
    return [{ ...one, said: one.kind === "absent" ? (given.paid ? "paid" : "none") : one.kind === "leave" ? (given.given ? "before" : "with") : one.kind === "other" ? "sum" : given.by === "none" ? "none" : given.by === "hand" ? "hand" : "paid" }]
  })
}

export type SlipPanel = "lines" | "standing" | null
export function PayrollSlipCard({ page, view, panel, onPanel, onChanged, onAsk }: { page: PayrollPage; view: PayrollPersonView; panel: SlipPanel; onPanel: (panel: SlipPanel) => void; onChanged: (said: string) => Promise<void>; /** Show the question about this person. */ onAsk: (question: PayrollQuestion) => void }) {
  const t = useTranslations("personnelPayroll"), p = useTranslations("payslip"), words = usePayslipWords(), refusal = usePayrollRefusal()
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState<string | null>(null)
  const { result } = view, open = page.state === "open", own = result.employer !== null, late = !open && page.payChangesIn !== null, answered = view.own ? [] : open ? answeredOf(view, own, false) : late && view.now ? answeredOf(view.now, own, true) : [], cost = result.employer ? result.employer.social + result.employer.unemployment + result.employer.medical : null
  const again = async (question: PayrollQuestion) => {
    // The slip of an approved month is not touched: the question is asked, and its answer is kept in the open month.
    if (late) { onAsk({ kind: question.kind, heldId: question.heldId }); return }
    setBusy(true); setFailed(null)
    const answer = await askJson(`${PAYROLL_API}/answers`, "POST", { month: page.month, kind: question.kind, heldId: question.heldId, ids: [view.id], clear: true })
    setBusy(false)
    if (!answer.ok) { setFailed(refusal(answer.body).text); return }
    onAsk({ kind: question.kind, heldId: question.heldId })
    await onChanged("")
  }
  return <section className="@container min-w-0 rounded-3xl border bg-card p-5" data-testid="payroll-slip" data-person={view.id} aria-label={view.name}>
    <div className="flex items-center gap-3"><Face name={view.name} /><div className="min-w-0"><h3 className="break-words text-xl font-bold leading-tight"><Link href={`/mtm/attendance/people/${encodeURIComponent(view.id)}?tab=pay`} prefetch={false} className="underline-offset-4 hover:underline">{view.name}</Link></h3><p className="break-words text-sm text-muted-foreground">{[view.position, view.unit].filter(Boolean).join(" · ")}</p></div></div>
    {result.lines.length ? <PayslipLines lines={result.lines} currency={view.currency} /> : <p className="mt-4 text-muted-foreground">{t("slip.noSalary")}</p>}
    <div className="mt-5 flex flex-wrap items-baseline justify-between gap-x-3 rounded-2xl border-2 border-orange-600 px-4 py-3"><span className="font-semibold">{t(result.complete ? "slip.gets" : "slip.soFar", { date: words.day(page.paidOn) })}</span><span className="text-2xl font-extrabold tabular-nums" data-testid="payroll-slip-pay">{words.money(result.pay, view.currency)}</span></div>
    {cost !== null ? <p className="mt-3 text-sm text-muted-foreground" data-testid="payroll-slip-cost">{t("slip.employer", { sum: words.money(cost, view.currency), total: words.money(result.gross + cost, view.currency) })}</p> : null}
    {result.notes.map((note) => <div key={note} className="mt-3"><Notice tone="warn" testId="payroll-over">{t(`slip.${note.replace(":", "_")}` as "slip.over_alimony")}</Notice></div>)}
    {view.own ? <p className="mt-3 text-sm text-muted-foreground" data-testid="payroll-own">{t("slip.own")}</p> : null}
    {answered.length ? <div className="mt-5"><h4 className="text-sm font-semibold text-muted-foreground">{t("slip.answers")}</h4>{late ? <p className="text-sm text-muted-foreground">{t("late.about", { month: words.month(page.payChangesIn!) })}</p> : null}<ul className="m-0 list-none divide-y p-0">{answered.map((one) => <li key={`${one.kind}-${one.heldId ?? ""}`} className="flex items-center justify-between gap-3 py-1.5" data-testid={`payroll-answered-${one.kind}`}><span className="min-w-0 break-words text-[15px]">{one.kind === "held" ? view.standing.held.find((row) => row.id === one.heldId)?.name : t(`tags.${one.kind as "sick"}`)}: <b>{t(`slip.said.${one.said as "paid"}`)}</b></span>
      <button type="button" className="min-h-10 shrink-0 rounded-full px-2 text-sm font-semibold text-orange-700 underline-offset-4 hover:underline dark:text-orange-300" disabled={busy} onClick={() => void again(one)}>{t(one.said === "waits" ? "late.answer" : "change")}</button></li>)}</ul></div> : null}
    {failed ? <div className="mt-3"><Notice tone="error">{failed}</Notice></div> : null}
    {panel === "lines" && open && !view.own && view.facts ? <LinesForm key={view.id} month={page.month} view={view} own={own} onDone={async (said) => { onPanel(null); await onChanged(said) }} onCancel={() => onPanel(null)} />
      : panel === "standing" && !view.own ? <StandingForm key={view.id} view={view} onDone={async (said) => { onPanel(null); await onChanged(said) }} onCancel={() => onPanel(null)} />
      : <div className="mt-5 flex flex-wrap gap-2">
        {open && !view.own && view.facts ? <Button type="button" variant="outline" className="min-h-11 rounded-full" data-testid="payroll-open-lines" onClick={() => onPanel("lines")}>{t("slip.lines")}</Button> : null}
        {!view.own ? <Button type="button" variant="outline" className="min-h-11 rounded-full" data-testid="payroll-open-standing" onClick={() => onPanel("standing")}>{t("slip.standing")}</Button> : null}
        {!open ? <Button asChild variant="outline" className="min-h-11 rounded-full"><a href={`${PAYROLL_API}/file?month=${page.month}&what=slip&agentId=${encodeURIComponent(view.id)}&inline=1`} target="_blank" rel="noopener" data-testid="payroll-slip-pdf">{p("pdf")}</a></Button> : null}</div>}
  </section>
}
