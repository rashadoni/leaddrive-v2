"use client"

/**
 * Personnel → «Əmək haqqı»: a month of pay (owner 2026-12-25 — «Давай, шаг 3», the mock docs/mockups/personnel-payroll —
 * «Давай, делай по макету»). The month is a path of four steps: the timesheet, what the CRM asks, a look at the figures,
 * the money. One question stands on the screen at a time; every person has a receipt that says how each line came out.
 *
 * Nothing is kept as «draft»: an open month is counted each time from what is known at that moment, and approving it
 * freezes the figures that are on the screen (src/lib/mtm/payroll-store.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, ChevronLeft, ChevronRight, Clock3 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { Face, FIELD, Notice, Picture, type DocumentPicture } from "@/components/mtm/attendance-document-parts"
import { PayrollBooks } from "@/components/mtm/attendance-payroll-books"
import { PAYROLL_API as API, PayrollSlipCard, usePayrollRefusal, type SlipPanel } from "@/components/mtm/attendance-payroll-slip"
import { PayrollQuestionCard, QUIET, QuestionFrame } from "@/components/mtm/attendance-payroll-question"
import { usePayslipWords } from "@/components/mtm/payslip-words"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { cn } from "@/lib/utils"
import { payField, readPay } from "@/lib/mtm/positions"
import { ownRates, payMonthAfter, QUESTION_KINDS, type PayrollFacts, type PayrollQuestion, type PayrollRules } from "@/lib/mtm/payroll"
import type { PayrollPage, PayrollPersonView } from "@/lib/mtm/payroll-store"

type Page = PayrollPage & { finance: boolean }
type Tell = { tone: "ok" | "error"; text: string } | null
const CARD = "rounded-3xl border bg-card p-5 sm:p-6", ROUND = "min-h-12 rounded-full px-6 text-[15px]"
const fold = (value: string) => value.toLocaleLowerCase("az").replaceAll("ı", "i").replaceAll("ə", "e").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
const SHOWN = 60, SEARCH_FROM = 12
const sameQuestion = (a: { id: string } & PayrollQuestion, b: { id: string } & PayrollQuestion) => a.id === b.id && a.kind === b.kind && a.heldId === b.heldId

/** The four steps, where the month is now, and what each says. */
function Path({ page, left }: { page: Page; left: number }) {
  const t = useTranslations("personnelPayroll"), words = usePayslipWords(), { timesheet } = page
  const now = page.state === "approved" ? 3 : left ? 1 : 2, paid = page.state === "approved" && page.today > page.paidOn
  const steps: Array<[string, string]> = [
    [t("path.timesheet"), t(!timesheet.finished ? "path.running" : timesheet.closed >= timesheet.people && timesheet.people > 0 ? "path.closed" : "path.finished")],
    [t("path.questions"), left ? t("question.left", { count: left }) : t("path.answered")], [t("path.check"), t(page.state === "approved" ? "path.approved" : "path.look")], [t("path.pay"), words.day(page.paidOn)],
  ]
  return <ol className="m-0 mt-5 grid list-none gap-2.5 p-0 @[34rem]:grid-cols-2 @[68rem]:grid-cols-4" data-testid="payroll-path">{steps.map(([name, about], index) => { const running = index === 0 && !timesheet.finished, done = (index < now && !running) || (index === 3 && paid), current = index === now && !done
    return <li key={name} data-state={done ? "done" : current ? "now" : running ? "running" : "next"} aria-current={current ? "step" : undefined} className={cn("flex items-center gap-3 rounded-2xl border-2 px-3.5 py-3", current ? "border-orange-600" : "border-transparent bg-muted/60")}>
      <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 font-bold", done ? "border-emerald-600 bg-emerald-600 text-white" : current ? "border-orange-600 bg-orange-600 text-white" : "border-border bg-card")} aria-hidden="true">{done ? <Check className="h-4 w-4" strokeWidth={3} /> : running ? <Clock3 className="h-4 w-4" strokeWidth={2.5} /> : index + 1}</span>
      <span className="min-w-0"><b className="block leading-tight">{name}</b><span className="block text-sm leading-snug text-muted-foreground">{about}</span></span></li> })}</ol>
}

/** The day the money is handed out; changed in place while the month is open. */
function PayDay({ page, onSaved }: { page: Page; onSaved: (said: string) => Promise<void> }) {
  const t = useTranslations("personnelPayroll"), words = usePayslipWords(), refusal = usePayrollRefusal()
  const [day, setDay] = useState<string | null>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  if (day === null) return <p className="text-[15px]">{t("approve.payDay")} <b>{words.day(page.paidOn)}</b> <button type="button" className={cn(QUIET, "ml-1")} data-testid="payroll-pay-day" onClick={() => setDay(page.paidOn)}>{t("change")}</button></p>
  return <form className="flex flex-wrap items-end gap-2.5" onSubmit={async (event) => { event.preventDefault(); setBusy(true); const answer = await askJson(`${API}/month`, "PUT", { month: page.month, paidOn: day }); setBusy(false); if (answer.ok) { setDay(null); await onSaved(t("approve.payDaySaved")) } else setProblem(refusal(answer.body).text) }}>
    <div className="space-y-1"><label htmlFor="payroll-day" className="block text-sm font-semibold">{t("approve.payDay")}</label><Input id="payroll-day" type="date" className={cn("min-h-12 rounded-xl text-base", problem && PROBLEM_FIELD)} value={day} disabled={busy} onChange={(event) => { setDay(event.target.value); setProblem(null) }} />{problem ? <FieldProblem text={problem} /> : null}</div>
    <Button type="submit" variant="outline" className={ROUND} disabled={busy || !day}>{t("save")}</Button><Button type="button" variant="ghost" className={ROUND} disabled={busy} onClick={() => setDay(null)}>{t("cancel")}</Button></form>
}

/** The advance of the month: who gets how much, looked through once and handed out; later — what was given and its files. */
function Advance({ page, onChanged }: { page: Page; onChanged: (said: string) => Promise<void> }) {
  const t = useTranslations("personnelPayroll"), words = usePayslipWords(), refusal = usePayrollRefusal(), { advance } = page, given = advance.state === "given"
  const [open, setOpen] = useState(false), [sums, setSums] = useState<Record<string, string>>(() => Object.fromEntries(advance.rows.map((one) => [one.id, payField(one.cents)]))), [on, setOn] = useState(advance.on ?? page.today), [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ field: string | null; text: string } | null>(null), [reason, setReason] = useState<string | null>(null)
  if (advance.state === "none") return null
  const total = (rows: ReadonlyArray<{ cents: number | null; currency: string }>) => [...new Set(rows.map((one) => one.currency))].map((currency) => words.money(rows.reduce((sum, one) => sum + (one.currency === currency ? one.cents ?? 0 : 0), 0), currency)).join(" · ")
  const typed = advance.rows.map((one) => { const read = readPay(sums[one.id] ?? ""); return { ...one, cents: read.ok ? read.cents : null } }), people = typed.filter((one) => one.cents).length
  const give = async () => {
    setBusy(true); setProblem(null)
    const answer = await askJson(`${API}/advance`, "POST", { month: page.month, paidOn: on, rows: advance.rows.map((one) => ({ id: one.id, cents: sums[one.id] ?? "" })) })
    if (answer.ok) { await onChanged(t("advance.saved")); return }
    setBusy(false); setProblem(refusal(answer.body))
  }
  const takeBack = async () => { setBusy(true); const answer = await askJson(`${API}/reopen`, "POST", { month: page.month, kind: "advance", reason }); if (answer.ok) { await onChanged(t("advance.takenBack")); return } setBusy(false); setProblem(refusal(answer.body)) }
  return <section className={CARD} data-testid="payroll-advance" data-state={advance.state}>
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3"><Picture name="salary" /><div className="min-w-0 flex-[1_1_16rem]"><h2 className="text-lg font-bold leading-snug">{given ? t("advance.givenTitle", { date: words.day(advance.on!) }) : t("advance.dueTitle", { date: words.day(advance.on!) })}</h2>
      <p className="text-muted-foreground">{given ? t("advance.given", { count: advance.rows.length, sum: total(advance.rows) }) : t("advance.due", { percent: page.rules.advancePercent })}</p></div>
      {given ? <div className="flex flex-wrap gap-2"><Button asChild variant="outline" className={ROUND}><a href={`${API}/file?month=${page.month}&run=advance&what=bank`} data-testid="payroll-advance-bank">{t("payout.bank")}</a></Button><Button asChild variant="outline" className={ROUND}><a href={`${API}/file?month=${page.month}&run=advance&what=sheet`}>{t("payout.sheet")}</a></Button>{page.isAdmin && page.state === "open" && reason === null ? <Button type="button" variant="ghost" className={ROUND} onClick={() => setReason("")}>{t("advance.takeBack")}</Button> : null}</div>
        : open ? null : <Button type="button" variant="outline" className={ROUND} data-testid="payroll-advance-open" onClick={() => setOpen(true)}>{t("advance.open")}</Button>}</div>
    {given && reason !== null ? <ReasonForm label={t("reopen.reason")} value={reason} busy={busy} problem={problem?.text ?? null} act={t("advance.takeBack")} onChange={(value) => { setReason(value); setProblem(null) }} onAct={() => void takeBack()} onCancel={() => { setReason(null); setProblem(null) }} /> : null}
    {!given && open ? <form className="mt-5 space-y-4 border-t pt-5" onSubmit={(event) => { event.preventDefault(); void give() }}>
      <ul className="m-0 grid list-none gap-2 p-0 @[44rem]:grid-cols-2">{advance.rows.map((one) => { const wrong = problem?.field === one.id; return <li key={one.id} className="flex items-center gap-3 rounded-2xl bg-muted/60 p-2.5"><Face name={one.name} /><label htmlFor={`advance-${one.id}`} className="min-w-0 flex-1 break-words font-semibold leading-snug">{one.name}{wrong ? <span className="block text-xs font-medium text-destructive">{problem!.text}</span> : null}</label><Input id={`advance-${one.id}`} inputMode="decimal" className={cn("h-11 w-28 shrink-0 rounded-xl bg-background text-right text-base", wrong && PROBLEM_FIELD)} value={sums[one.id] ?? ""} disabled={busy} onChange={(event) => { setSums((current) => ({ ...current, [one.id]: event.target.value })); setProblem(null) }} /></li> })}</ul>
      <p className="text-sm text-muted-foreground">{t("advance.hint")}</p>
      <div className="flex flex-wrap items-end gap-3"><div className="space-y-1"><label htmlFor="payroll-advance-on" className="block text-sm font-semibold">{t("advance.on")}</label><Input id="payroll-advance-on" type="date" className={cn("min-h-12 rounded-xl text-base", problem?.field === "paidOn" && PROBLEM_FIELD)} value={on} disabled={busy} onChange={(event) => setOn(event.target.value)} /></div>
        <Button type="submit" className={ROUND} disabled={busy || !people} data-testid="payroll-advance-give">{t("advance.give", { count: people, sum: total(typed) })}</Button><Button type="button" variant="ghost" className={ROUND} disabled={busy} onClick={() => setOpen(false)}>{t("cancel")}</Button></div>
      {problem && (!problem.field || problem.field === "paidOn") ? <Notice tone="error">{problem.text}</Notice> : null}</form> : null}
  </section>
}
function ReasonForm({ label, value, busy, problem, act, onChange, onAct, onCancel }: { label: string; value: string; busy: boolean; problem: string | null; act: string; onChange: (value: string) => void; onAct: () => void; onCancel: () => void }) {
  const t = useTranslations("personnelPayroll")
  return <form className="mt-4 space-y-3 border-t pt-4" data-testid="payroll-reason-form" onSubmit={(event) => { event.preventDefault(); onAct() }}><label htmlFor="payroll-reason" className="block text-sm font-semibold">{label}</label><Input id="payroll-reason" autoFocus maxLength={300} className={cn("min-h-12 max-w-xl rounded-xl text-base", problem && PROBLEM_FIELD)} value={value} disabled={busy} onChange={(event) => onChange(event.target.value)} />{problem ? <FieldProblem text={problem} /> : null}
    <div className="flex flex-wrap gap-2"><Button type="submit" variant="outline" className={ROUND} disabled={busy} data-testid="payroll-reason-act">{act}</Button><Button type="button" variant="ghost" className={ROUND} disabled={busy} onClick={onCancel}>{t("cancel")}</Button></div></form>
}

/** An approved month: the bank's list, the sheet, the payslips that are out already, the drafts in «Maliyyə». */
function Payout({ page, waiting, onAsk, onChanged }: { page: Page; /** Whoever has a question since the approval. */ waiting: string[]; onAsk: () => void; onChanged: (said: string) => Promise<void> }) {
  const t = useTranslations("personnelPayroll"), words = usePayslipWords(), refusal = usePayrollRefusal(), month = words.month(page.month)
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState<string | null>(null), [reason, setReason] = useState<string | null>(null), [books, setBooks] = useState(false)
  const banked = page.people.filter((one) => one.standing.account && one.result.pay > 0).length, hands = page.people.filter((one) => !one.standing.account && one.result.pay > 0).length
  const act = async (path: string, body: unknown, said: string) => { setBusy(true); setFailed(null); const answer = await askJson(`${API}/${path}`, "POST", body); if (answer.ok) { setReason(null); await onChanged(said) } else setFailed(refusal(answer.body).text); setBusy(false) }
  const tile = (picture: DocumentPicture, name: string, about: string, done = false) => <><Picture name={picture} /><span className="min-w-0"><b className="block leading-tight">{name}</b><span className={cn("mt-0.5 block text-sm leading-snug", done ? "font-semibold text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>{done ? "✓ " : ""}{about}</span></span></>
  const box = "flex min-h-24 items-center gap-3 rounded-2xl border-2 border-transparent bg-muted/60 p-3.5 text-left", live = "hover:border-border hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
  const due = page.changed.filter((one) => one.difference.net > 0), over = page.changed.filter((one) => one.difference.net <= 0)
  return <section className={CARD} data-testid="payroll-payout">
    <h2 className="text-xl font-bold leading-snug sm:text-2xl">{t("payout.title", { month })}</h2><p className="mt-1 text-muted-foreground">{t("payout.by", { name: page.approved?.by ?? "", date: page.approved ? words.day(page.approved.on.slice(0, 10)) : "" })}</p>
    <div className="mt-4 grid gap-2.5 @[34rem]:grid-cols-2 @[68rem]:grid-cols-5">
      {banked ? <a href={`${API}/file?month=${page.month}&what=bank`} className={cn(box, live)} data-testid="payroll-bank">{tile("salary", t("payout.bank"), t("payout.bankFor", { count: banked }))}</a> : <div className={box} data-testid="payroll-bank-none">{tile("salary", t("payout.bank"), t("payout.bankNone"))}</div>}
      <a href={`${API}/file?month=${page.month}&what=sheet`} className={cn(box, live)} data-testid="payroll-sheet">{tile("pdf", t("payout.sheet"), hands ? t("payout.sheetFor", { count: hands }) : t("payout.sheetAll"))}</a>
      <div className={box} data-testid="payroll-slips-out">{tile("signed", t("payout.slips"), t("payout.slipsOut"), true)}</div>
      {page.paymentOrders ? <Link href="/finance?tab=payments" prefetch={false} className={cn(box, live)} data-testid="payroll-finance-done">{tile("settlement", t("payout.finance"), t("payout.financeDone", { count: page.paymentOrders }), true)}</Link>
        : page.finance ? <button type="button" className={cn(box, live)} disabled={busy} data-testid="payroll-finance" onClick={() => void act("finance", { month: page.month }, t("payout.financeSaid"))}>{tile("settlement", t("payout.finance"), t("payout.financeAbout"))}</button> : null}
      <button type="button" className={cn(box, live, "aria-expanded:border-orange-600 aria-expanded:bg-card")} aria-expanded={books} data-testid="payroll-books" onClick={() => setBooks(!books)}>{tile("template", t("payout.books"), t("payout.booksAbout"))}</button></div>
    {books ? <div className="mt-4 border-t pt-4"><PayrollBooks key={page.month} month={page.month} /></div> : null}
    {waiting.length ? <div className="mt-5 flex flex-wrap items-center gap-3 rounded-2xl border border-l-4 border-l-amber-500 p-4" data-testid="payroll-late"><p className="min-w-0 flex-[1_1_16rem]">{t("late.new", { count: waiting.length, name: waiting[0] })}</p><Button type="button" variant="outline" className={ROUND} data-testid="payroll-late-ask" onClick={onAsk}>{t("late.answer")}</Button></div> : null}
    {page.changed.length ? <div className="mt-5 rounded-2xl border border-l-4 border-l-amber-500 p-4" data-testid="payroll-changed"><h3 className="font-bold">{t("changed.title", { month })}</h3><p className="mt-0.5 text-sm text-muted-foreground">{t("changed.about")}</p>
      <ul className="m-0 mt-2 list-none divide-y p-0">{page.changed.map((one) => <li key={one.id} className="flex items-baseline justify-between gap-3 py-2"><span className="min-w-0 break-words font-semibold">{one.name}<span className="block text-sm font-normal text-muted-foreground">{t("changed.line", { gross: words.money(one.difference.gross, one.currency), withheld: words.money(one.difference.gross - one.difference.net, one.currency) })}</span></span><b className="whitespace-nowrap tabular-nums">{one.difference.net > 0 ? "+" : "−"}{words.money(Math.abs(one.difference.net), one.currency)}</b></li>)}</ul>
      {due.length ? page.payChangesIn ? <Button type="button" className={cn(ROUND, "mt-3 h-auto whitespace-normal")} disabled={busy} data-testid="payroll-pay-differences" onClick={() => void act("differences", { month: page.month, ids: due.map((one) => one.id) }, t("changed.saved", { month: words.month(page.payChangesIn!) }))}>{t("changed.pay", { month: words.month(page.payChangesIn) })}</Button> : <p className="mt-3 text-sm">{t("changed.wait")}</p> : null}
      {over.length ? <p className="mt-3 text-sm text-muted-foreground">{t("changed.over")}</p> : null}</div> : null}
    {failed && reason === null ? <div className="mt-4"><Notice tone="error">{failed}</Notice></div> : null}
    {page.isAdmin ? reason === null ? <button type="button" className={cn(QUIET, "mt-4 text-muted-foreground dark:text-muted-foreground")} disabled={busy} data-testid="payroll-reopen" onClick={() => { setReason(""); setFailed(null) }}>{t("reopen.open")}</button>
      : <><p className="mt-4 text-sm text-muted-foreground">{t("reopen.about")}</p><ReasonForm label={t("reopen.reason")} value={reason} busy={busy} problem={failed} act={t("reopen.act")} onChange={(value) => { setReason(value); setFailed(null) }} onAct={() => void act("reopen", { month: page.month, reason }, t("reopen.done", { month }))} onCancel={() => { setReason(null); setFailed(null) }} /></> : null}
  </section>
}

/** Set once: the days of pay, whose taxes the CRM counts, and the people with alimony, a debt or a relief. */
function Settings({ page, onChanged, onPerson }: { page: Page; onChanged: (said: string) => Promise<void>; onPerson: (id: string) => void }) {
  const t = useTranslations("personnelPayroll"), refusal = usePayrollRefusal(), { rules } = page
  const [open, setOpen] = useState<"days" | "taxes" | "held" | "relief" | null>(null), [draft, setDraft] = useState({ payDay: String(rules.payDay), payNext: rules.payNext, advance: rules.advanceDay !== null, advanceDay: String(rules.advanceDay ?? 20), advancePercent: String(rules.advancePercent) }), [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ field: string | null; text: string } | null>(null), [who, setWho] = useState("")
  const whole = (value: string) => (/^\d+$/.test(value.trim()) ? Number(value) : value)
  const save = async (next: Record<string, unknown>) => { setBusy(true); setProblem(null); const answer = await askJson(`${API}/month`, "PUT", { month: page.month, rules: next }); setBusy(false); if (answer.ok) { setOpen(null); await onChanged(t("settings.saved")) } else setProblem(refusal(answer.body)) }
  const held = page.people.filter((one) => one.standing.held.length), relief = page.people.filter((one) => one.standing.relief.status || one.standing.relief.dependents || !one.standing.mainJob)
  const about = { days: t(rules.advanceDay ? "settings.daysAdvance" : "settings.days", { advance: rules.advanceDay ?? 0, percent: rules.advancePercent, pay: rules.payDay, next: rules.payNext ? "yes" : "no" }), taxes: t(`settings.taxes_${rules.sector ?? "none"}`), held: held.length ? t("settings.people", { count: held.length }) : t("settings.nobody"), relief: relief.length ? t("settings.people", { count: relief.length }) : t("settings.nobody") }
  const PICTURES = { days: "deadline", taxes: "contract", held: "settlement", relief: "acquaintance" } as const
  const num = (field: "payDay" | "advanceDay" | "advancePercent", label: string) => <div className="w-full min-w-0 max-w-[12rem] space-y-1"><label htmlFor={`payroll-set-${field}`} className="block text-sm font-semibold">{label}</label><Input id={`payroll-set-${field}`} inputMode="numeric" className={cn("min-h-12 rounded-xl text-base", problem?.field === field && PROBLEM_FIELD)} value={draft[field]} disabled={busy} onChange={(event) => { setDraft({ ...draft, [field]: event.target.value }); setProblem(null) }} />{problem?.field === field ? <FieldProblem text={problem.text} /> : null}</div>
  const wanted = fold(who.trim()), found = wanted ? page.people.filter((one) => fold(one.name).includes(wanted)).slice(0, 8) : []
  const people = (list: readonly PayrollPersonView[]) => <div className="space-y-3">{list.length ? <ul className="m-0 grid list-none gap-2 p-0 @[34rem]:grid-cols-2">{list.map((one) => <li key={one.id}><button type="button" className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-muted/60 p-2.5 text-left hover:bg-muted" onClick={() => onPerson(one.id)}><Face name={one.name} /><span className="min-w-0"><b className="block break-words leading-snug">{one.name}</b><span className="block break-words text-sm text-muted-foreground">{open === "held" ? one.standing.held.map((row) => row.name).join(", ") : one.position}</span></span></button></li>)}</ul> : null}
    <div className="max-w-md space-y-2"><label htmlFor="payroll-who" className="block text-sm font-semibold">{t("settings.add")}</label><Input id="payroll-who" type="search" className="min-h-12 rounded-xl text-base" placeholder={t("people.search")} value={who} onChange={(event) => setWho(event.target.value)} />{found.map((one) => <button key={one.id} type="button" className="flex min-h-12 w-full items-center gap-3 rounded-2xl bg-muted/60 p-2 text-left font-semibold hover:bg-muted" onClick={() => { setWho(""); onPerson(one.id) }}><Face name={one.name} className="h-9 w-9" />{one.name}</button>)}</div></div>
  return <section className={CARD} data-testid="payroll-settings"><h2 className="text-lg font-bold">{t("settings.title")}</h2>
    <div className="mt-4 grid gap-2.5 @[34rem]:grid-cols-2 @[68rem]:grid-cols-4">{(["days", "taxes", "held", "relief"] as const).map((one) => <button key={one} type="button" aria-expanded={open === one} data-testid={`payroll-setting-${one}`} className={cn("flex min-h-24 items-center gap-3 rounded-2xl border-2 bg-muted/60 p-3.5 text-left hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", open === one ? "border-orange-600" : "border-transparent hover:border-border")} onClick={() => { setOpen(open === one ? null : one); setProblem(null) }}>
      <Picture name={PICTURES[one]} /><span className="min-w-0"><b className="block leading-tight">{t(`settings.name.${one}`)}</b><span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{about[one]}</span></span></button>)}</div>
    {open ? <div className="mt-5 border-t pt-5" data-testid={`payroll-setting-panel-${open}`}>
      {open === "days" ? <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save({ payDay: whole(draft.payDay), payNext: draft.payNext, advanceDay: draft.advance ? whole(draft.advanceDay) : null, ...(draft.advance ? { advancePercent: whole(draft.advancePercent) } : {}) }) }}>
        <div className="flex flex-wrap gap-3">{num("payDay", t("settings.payDay"))}<div className="w-full min-w-0 max-w-[16rem] space-y-1"><label htmlFor="payroll-set-next" className="block text-sm font-semibold">{t("settings.payMonth")}</label><select id="payroll-set-next" className={FIELD} value={draft.payNext ? "next" : "same"} disabled={busy} onChange={(event) => setDraft({ ...draft, payNext: event.target.value === "next" })}><option value="next">{t("settings.payNext")}</option><option value="same">{t("settings.paySame")}</option></select></div></div>
        <label className="flex min-h-11 items-center gap-2.5 text-[15px] font-semibold"><input type="checkbox" className="h-5 w-5 accent-orange-600" checked={draft.advance} disabled={busy} onChange={(event) => setDraft({ ...draft, advance: event.target.checked })} />{t("settings.advance")}</label>
        {draft.advance ? <div className="flex flex-wrap gap-3">{num("advanceDay", t("settings.advanceDay"))}{num("advancePercent", t("settings.advancePercent"))}</div> : null}
        <Button type="submit" className={ROUND} disabled={busy} data-testid="payroll-days-save">{t(busy ? "saving" : "save")}</Button></form>
      : open === "taxes" ? <div className="space-y-3"><p className="max-w-prose text-muted-foreground">{t("sector.about")}</p><div className="flex flex-wrap gap-2.5">{(["private", "hand"] as const).map((one) => <button key={one} type="button" aria-pressed={rules.sector === one} disabled={busy} className={cn("min-h-12 rounded-full border-2 bg-card px-5 py-2 text-left text-[15px] font-semibold", rules.sector === one ? "border-orange-600 text-orange-700 dark:text-orange-300" : "border-border hover:border-foreground/40")} onClick={() => void save({ sector: one })}>{t(`sector.${one}`)}</button>)}</div></div>
      : people(open === "held" ? held : relief)}
      {problem && !problem.field ? <div className="mt-3"><Notice tone="error">{problem.text}</Notice></div> : null}</div> : null}
  </section>
}

export function MtmAttendancePayrollPage() {
  const t = useTranslations("personnelPayroll"), words = usePayslipWords(), refusal = usePayrollRefusal()
  const [page, setPage] = useState<Page | null>(null), [failed, setFailed] = useState<string | null>(null), [tell, setTell] = useState<Tell>(null), [busy, setBusy] = useState(false)
  const [chosen, setChosen] = useState<string | null>(null), [focus, setFocus] = useState<({ id: string } & PayrollQuestion) | null>(null), [later, setLater] = useState<string[]>([]), [panel, setPanel] = useState<SlipPanel>(null), [query, setQuery] = useState("")
  const reads = useRef(0), askRef = useRef<HTMLDivElement | null>(null), slipRef = useRef<HTMLDivElement | null>(null)
  const load = useCallback(async (month: string | null) => {
    const read = ++reads.current, answer = await askJson(`${API}${month ? `?month=${month}` : ""}`)
    // The answer of a month left meanwhile does not come back over the new one.
    if (read !== reads.current) return
    if (answer.ok) { const next = answer.data as Page; setPage(next); setFailed(null) } else setFailed(refusal(answer.body).text)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the words of a refusal do not start another read
  }, [])
  useEffect(() => { void load(new URLSearchParams(window.location.search).get("month")) }, [load])
  const reload = useCallback(async (said: string) => { await load(page?.month ?? null); setTell(said ? { tone: "ok", text: said } : null) }, [load, page?.month])

  const queue = useMemo(() => {
    const all = (page?.state === "open" ? page.people : []).filter((one) => !one.own && one.facts).flatMap((view) => view.questions.map((question) => ({ view: view as PayrollPersonView & { facts: PayrollFacts }, question, key: `${view.id}:${question.kind}:${question.heldId ?? ""}` })))
    const order = (kind: PayrollQuestion["kind"]) => QUESTION_KINDS.indexOf(kind)
    return all.sort((a, b) => later.indexOf(a.key) - later.indexOf(b.key) || order(a.question.kind) - order(b.question.kind))
  }, [later, page])

  if (failed && !page) return <div className="space-y-4"><h1 className="text-2xl font-bold">{t("pageTitle")}</h1><Notice tone="error" testId="payroll-failed">{failed} <button type="button" className="font-semibold underline" onClick={() => void load(null)}>{t("retry")}</button></Notice></div>
  if (!page) return <div className="space-y-4"><h1 className="text-2xl font-bold">{t("pageTitle")}</h1><p role="status" className="text-muted-foreground">{t("loading")}</p></div>

  const open = page.state === "open", sectorAsked = open && page.rules.sector === null, 
    // Whether anybody's taxes are asked about depends on the first answer: until then they are not counted as questions.
    left = queue.filter((one) => !sectorAsked || one.question.kind !== "taxes").length + (sectorAsked ? 1 : 0), ownWaits = open && page.people.some((one) => one.own && one.questions.length)
  const asked = sectorAsked ? null : (focus && queue.find((one) => sameQuestion({ id: one.view.id, ...one.question }, focus))) || queue[0] || null
  // An approved month asks only what somebody opened, or what has come up since: the answer goes to the open month.
  const lateOf = (one: PayrollPersonView | undefined) => (!open && page.payChangesIn && one?.now && !one.own ? { ...one, facts: one.now.facts, answers: one.now.answers, questions: one.now.questions } : null), late = focus ? lateOf(page.people.find((one) => one.id === focus.id)) : null, waiting = page.people.filter((one) => lateOf(one)?.questions.length)
  const view = page.people.find((one) => one.id === (chosen ?? asked?.view.id)) ?? page.people[0] ?? null
  const wanted = fold(query.trim()), listed = page.people.filter((one) => !wanted || fold(`${one.name} ${one.position ?? ""}`).includes(wanted)), shown = listed.slice(0, SHOWN)
  const month = words.month(page.month), current = page.today.slice(0, 7), ahead = page.people.reduce((most, one) => Math.max(most, one.facts?.ahead ?? 0), 0), below = page.people.filter((one) => one.result.pay < 0)
  // The month goes into the address with the press itself, never when its answer comes: Next takes a changed address for a
  // navigation, and one written later cancelled the section the person had opened from the menu meanwhile.
  const go = (by: number) => { const month = payMonthAfter(page.month, by); window.history.replaceState(null, "", `?month=${month}`); setPage(null); setChosen(null); setFocus(null); setLater([]); setPanel(null); setTell(null); void load(month) }
  const ask = (question: { id: string } & PayrollQuestion) => { setFocus(question); setChosen(question.id); window.setTimeout(() => askRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }), 60) }
  const setSector = async (sector: PayrollRules["sector"]) => { setBusy(true); const answer = await askJson(`${API}/month`, "PUT", { month: page.month, rules: { sector } }); if (answer.ok) await reload(""); else setTell({ tone: "error", text: refusal(answer.body).text }); setBusy(false) }
  const approve = async () => {
    setBusy(true); setTell(null)
    const answer = await askJson(`${API}/approve`, "POST", { month: page.month, seal: page.seal })
    if (answer.ok) { await reload(t("approve.done", { month })); window.scrollTo?.({ top: 0, behavior: "smooth" }) }
    else { const said = refusal(answer.body); if (answer.body?.code === "MTM_ATTENDANCE_PAYROLL_CHANGED" || answer.body?.code === "MTM_ATTENDANCE_PAYROLL_QUESTIONS") await load(page.month); setTell({ tone: "error", text: said.text }) }
    setBusy(false)
  }
  const tagsOf = (one: PayrollPersonView): ReactNode[] => {
    const { facts, answers } = one, tag = (key: string, text: string) => <span key={key} className="rounded-lg border bg-card px-2 py-0.5 text-[13px] font-medium text-muted-foreground">{text}</span>
    if (!facts) return []
    return [facts.sick?.days ? tag("sick", t("tags.sickDays", { count: facts.sick.days })) : null, facts.leave?.days ? tag("leave", t("tags.leaveDays", { count: facts.leave.days })) : null, facts.trip?.days ? tag("trip", t("tags.tripDays", { count: facts.trip.days })) : null,
      answers.overtime && answers.overtime.by !== "none" ? tag("overtime", `+${words.hours(facts.overtime.minutes)}`) : null, facts.bonuses.length ? tag("bonus", t("tags.bonus")) : null, facts.held.some((row) => row.kind === "alimony") ? tag("alimony", t("tags.alimony")) : null].filter(Boolean)
  }
  const pickPerson = (id: string, next: SlipPanel = null) => { setChosen(id); setPanel(next); if (next) window.setTimeout(() => slipRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" }), 60) }

  return <div className="@container space-y-4" data-testid="payroll-page" data-month={page.month} data-state={page.state}>
    <section className={CARD}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3"><Picture name="salary" className="h-14 w-14" /><div className="min-w-0 flex-[1_1_18rem]"><h1 className="text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">{t("title", { month: words.monthYear(page.month) })}</h1><p className="mt-1 max-w-prose text-muted-foreground">{t("about")}</p></div>
        <div className="flex items-center gap-2"><Button type="button" variant="outline" className="h-12 w-12 rounded-full p-0" aria-label={t("monthBefore")} title={words.monthYear(payMonthAfter(page.month, -1))} data-testid="payroll-month-before" onClick={() => go(-1)}><ChevronLeft className="h-5 w-5" aria-hidden="true" /></Button><Button type="button" variant="outline" className="h-12 w-12 rounded-full p-0" aria-label={t("monthAfter")} title={words.monthYear(payMonthAfter(page.month, 1))} disabled={page.month >= current} data-testid="payroll-month-after" onClick={() => go(1)}><ChevronRight className="h-5 w-5" aria-hidden="true" /></Button></div></div>
      {page.people.length ? <Path page={page} left={left} /> : null}
    </section>
    {tell ? <Notice tone={tell.tone} testId="payroll-tell">{tell.text}</Notice> : null}{failed ? <Notice tone="error">{failed}</Notice> : null}
    {!page.people.length ? <section className={cn(CARD, "flex flex-wrap items-center gap-5")} data-testid="payroll-empty"><Picture name="hire" className="h-20 w-20" /><div className="min-w-0 flex-[1_1_18rem]"><h2 className="text-xl font-bold">{t("empty.title")}</h2><p className="mt-1.5 max-w-prose text-muted-foreground">{t("empty.about")}</p><Button asChild className={cn(ROUND, "mt-4")}><Link href="/mtm/attendance/people" prefetch={false}>{t("empty.open")}</Link></Button></div></section> : <>
      {page.advance.state === "due" ? <Advance key={page.month} page={page} onChanged={reload} /> : null}
      <div ref={askRef} className="scroll-mt-20">
        {late && focus ? <div className="mb-4"><PayrollQuestionCard key={`${focus.id}:${focus.kind}:${focus.heldId ?? ""}:late`} month={page.month} view={late} question={{ kind: focus.kind, heldId: focus.heldId }} rates={ownRates(page.rules, late.currency, page.month)} label={t("late.label", { month })} others={[]} mayFinishLater
          onAnswered={async (said) => { setFocus(null); await reload(said || t("late.saved")) }} onLater={() => setFocus(null)} /></div> : null}
        {!open ? <Payout key={page.month} page={page} waiting={waiting.map((one) => one.name)} onAsk={() => ask({ id: waiting[0].id, ...waiting[0].now!.questions[0] })} onChanged={reload} />
          : sectorAsked ? <QuestionFrame testId="payroll-sector" picture="contract" left={t("question.left", { count: left })} title={t("sector.title")} about={t("sector.about")}><div className="flex flex-wrap gap-2.5"><Button type="button" className={cn(ROUND, "h-auto whitespace-normal py-2.5")} disabled={busy} data-testid="payroll-sector-private" onClick={() => void setSector("private")}>{t("sector.private")}</Button><Button type="button" variant="outline" className={cn(ROUND, "h-auto whitespace-normal py-2.5")} disabled={busy} data-testid="payroll-sector-hand" onClick={() => void setSector("hand")}>{t("sector.hand")}</Button></div></QuestionFrame>
          : asked ? <PayrollQuestionCard key={`${asked.key}:${page.seal}`} month={page.month} view={asked.view} question={asked.question} rates={ownRates(page.rules, asked.view.currency, page.month)} label={t("question.left", { count: left })} others={queue.filter((one) => one.question.kind === asked.question.kind && one.view.id !== asked.view.id && one.question.kind !== "held").map((one) => one.view.id)} mayFinishLater={queue.length > 1}
            onAnswered={async (said) => { setFocus(null); setChosen(null); await reload(said) }} onLater={() => { setFocus(null); setChosen(null); setLater((list) => [...list.filter((one) => one !== asked.key), asked.key]) }} />
          : <section className={CARD} data-testid="payroll-approve"><div className="grid gap-x-5 gap-y-3 @[36rem]:grid-cols-[auto_minmax(0,1fr)]"><Picture name="signed" className="h-16 w-16 rounded-[1.25rem]" /><div className="min-w-0"><h2 className="text-xl font-bold leading-snug sm:text-2xl">{t(ownWaits ? "approve.ownTitle" : "approve.title")}</h2><p className="mt-1.5 max-w-prose text-muted-foreground">{t(ownWaits ? "approve.ownAbout" : "approve.about", { month })}</p>
            {!page.timesheet.finished ? <div className="mt-3"><Notice tone="warn" testId="payroll-running">{t("approve.running", { count: ahead })}</Notice></div> : null}
            {page.reopenReason ? <p className="mt-3 text-sm text-muted-foreground" data-testid="payroll-reopened">{t("approve.reopened", { reason: page.reopenReason })}</p> : null}
            {below.length ? <div className="mt-3"><Notice tone="error" testId="payroll-below">{t("approve.below", { name: below[0].name })}</Notice></div> : null}
            <div className="mt-3"><PayDay key={page.paidOn} page={page} onSaved={reload} /></div>
            <div className="mt-4"><Button type="button" className={cn(ROUND, "h-auto whitespace-normal py-2.5")} disabled={busy || ownWaits || below.length > 0} data-testid="payroll-approve-act" onClick={() => void approve()}>{busy ? t("saving") : t("approve.act", { month })}</Button></div></div></div></section>}
      </div>
      {page.advance.state === "given" ? <Advance key={`${page.month}-given`} page={page} onChanged={reload} /> : null}
      <section className={CARD}>
        {page.totals.map((one) => <div key={one.currency} className="grid gap-2.5 @[40rem]:grid-cols-3" data-testid="payroll-totals"><div className="rounded-2xl border-2 border-orange-600 px-4 py-3"><b className="block text-2xl font-extrabold tabular-nums" data-testid="payroll-total-pay">{words.money(one.pay, one.currency)}</b><span className="text-sm text-muted-foreground">{t("totals.pay", { date: words.day(page.paidOn) })}</span></div>
          <div className="rounded-2xl bg-muted/60 px-4 py-3"><b className="block text-2xl font-extrabold tabular-nums">{words.money(one.gross, one.currency)}</b><span className="text-sm text-muted-foreground">{t("totals.gross", { month })}</span></div>
          <div className="rounded-2xl bg-muted/60 px-4 py-3"><b className="block text-2xl font-extrabold tabular-nums">{one.employer === null ? "—" : words.money(one.gross + one.employer, one.currency)}</b><span className="text-sm text-muted-foreground">{t(one.employer === null ? "totals.costUnknown" : "totals.cost")}</span></div></div>)}
        {left && open ? <p className="mt-3 text-sm text-muted-foreground">{t("totals.soFar")}</p> : null}
        {page.people.length > SEARCH_FROM ? <Input type="search" className="mt-4 min-h-12 max-w-md rounded-xl text-base" placeholder={t("people.search")} aria-label={t("people.search")} value={query} data-testid="payroll-search" onChange={(event) => setQuery(event.target.value)} /> : null}
        <div className="mt-4 grid items-start gap-2 @[62rem]:grid-cols-[minmax(0,1fr)_minmax(0,27rem)] @[62rem]:gap-x-5" style={{ gridTemplateRows: `repeat(${Math.max(1, shown.length)}, auto) 1fr`, "--payroll-rows": shown.length + 1 } as CSSProperties}>
          {shown.map((one, index) => { const on = one.id === view?.id, waits = one.questions[0]; return <div key={one.id} className={cn("grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-x-3 rounded-2xl border-2 px-3 py-2.5 @[62rem]:col-start-1", on ? "border-orange-600 bg-card" : "border-transparent bg-muted/60 hover:border-border")} style={{ order: index * 2 }} data-testid="payroll-person" data-person={one.id}>
            <button type="button" className="col-span-3 grid grid-cols-subgrid items-center text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-pressed={on} onClick={() => pickPerson(one.id)}><Face name={one.name} /><span className="min-w-0"><b className="block break-words leading-tight">{one.name}</b><span className="block break-words text-sm text-muted-foreground">{one.position}</span></span><span className="whitespace-nowrap text-lg font-extrabold tabular-nums">{one.facts?.salary === null && !one.result.gross ? "?" : words.sum(one.result.pay)}</span></button>
            {tagsOf(one).length || waits ? <div className="col-span-2 col-start-2 mt-1.5 flex flex-wrap gap-1.5">{waits && open ? one.own ? <span className="rounded-lg border px-2 py-0.5 text-[13px] font-semibold text-muted-foreground">{t("tags.admin")}</span> : <button type="button" className="rounded-lg border border-orange-600 px-2 py-0.5 text-[13px] font-semibold text-orange-700 dark:text-orange-300" data-testid="payroll-person-question" onClick={() => ask({ id: one.id, ...waits })}>{t("tags.question", { count: one.questions.length })}</button> : null}{tagsOf(one)}</div> : null}</div> })}
          {/* Beside the list where there is room; under the person who was pressed where there is not. */}
          {view ? <div ref={slipRef} className={cn("scroll-mt-20 @[62rem]:sticky @[62rem]:top-4 @[62rem]:col-start-2 @[62rem]:block @[62rem]:[grid-row:1_/_span_var(--payroll-rows)]", chosen === null && "hidden")} style={{ order: shown.findIndex((one) => one.id === view.id) * 2 + 1 }}><PayrollSlipCard page={page} view={view} panel={panel} onPanel={setPanel} onChanged={reload} onAsk={(question) => ask({ id: view.id, ...question })} /></div> : null}
        </div>
        {listed.length > shown.length ? <p className="mt-3 text-sm text-muted-foreground">{t("people.more", { count: listed.length - shown.length })}</p> : !listed.length ? <p className="py-4 text-center text-muted-foreground">{t("people.none")}</p> : null}
        {page.leaving.length ? <div className="mt-4 space-y-1 text-sm" data-testid="payroll-leaving">{page.leaving.map((one) => <p key={one.id}><Link href={`/mtm/attendance/people/${encodeURIComponent(one.id)}?tab=exit`} prefetch={false} className="font-semibold text-orange-700 underline-offset-4 hover:underline dark:text-orange-300">{one.name}</Link> <span className="text-muted-foreground">{t("people.leaving", { date: words.day(one.lastDay) })}</span></p>)}</div> : null}
      </section>
      {open ? <Settings key={`${page.month}-${JSON.stringify(page.rules)}`} page={page} onChanged={reload} onPerson={(id) => pickPerson(id, "standing")} /> : null}</>}
  </div>
}
