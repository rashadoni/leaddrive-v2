"use client"

/**
 * Personnel → «Əmək haqqı» → one question at a time (owner's mock docs/mockups/personnel-payroll — «Давай, делай по
 * макету»): what the CRM cannot know about a month — has the doctor's paper come, were those hours overtime, was the leave
 * paid before it began. The sum stands on the button before it is pressed; where the CRM lacks something it is asked for,
 * and any sum may be written by hand instead. The server counts it again (src/lib/mtm/payroll.ts).
 */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { Picture, type DocumentPicture } from "@/components/mtm/attendance-document-parts"
import { PAYROLL_API, usePayrollRefusal } from "@/components/mtm/attendance-payroll-slip"
import { usePayslipWords } from "@/components/mtm/payslip-words"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { getCurrencySymbol } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { payField, readPay } from "@/lib/mtm/positions"
import type { SettlementRates } from "@/lib/mtm/final-settlement"
import { NIGHT_RATES } from "@/lib/mtm/payroll-rules"
import { commonAnswer, leaveByRule, leaveInHand, leaveLacks, leaveLast, nightByRule, offdayByRule, overtimeByRule, sickByRule, TAX_LINES, type PayrollFacts, type PayrollQuestion, type QuestionKind } from "@/lib/mtm/payroll"
import type { PayrollPersonView } from "@/lib/mtm/payroll-store"

const PICTURE: Record<QuestionKind, DocumentPicture> = { salary: "salary", absent: "deadline", leave: "leave", sick: "certificate", other: "certificate", overtime: "waiting", offday: "waiting", night: "waiting", held: "settlement", taxes: "contract" }

export function QuestionFrame({ picture, left, title, about, children, foot, testId }: { picture: DocumentPicture; left: string; title: ReactNode; about?: ReactNode; children: ReactNode; foot?: ReactNode; testId: string }) {
  return <section className="@container rounded-3xl border bg-card p-5 sm:p-6" data-testid={testId} aria-live="polite">
    <div className="grid gap-x-5 gap-y-3 @[36rem]:grid-cols-[auto_minmax(0,1fr)]"><Picture name={picture} className="h-16 w-16 rounded-[1.25rem]" />
      <div className="min-w-0"><p className="text-[15px] font-semibold text-orange-700 dark:text-orange-300" data-testid="payroll-left">{left}</p>
        <h2 className="mt-1 break-words text-xl font-bold leading-snug sm:text-2xl">{title}</h2>{about ? <div className="mt-1.5 max-w-prose text-muted-foreground">{about}</div> : null}
        <div className="mt-4">{children}</div>{foot ? <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-3">{foot}</div> : null}</div></div>
  </section>
}
export const QUIET = "min-h-10 text-left text-[15px] font-semibold text-orange-700 underline-offset-4 hover:underline disabled:opacity-50 dark:text-orange-300"

/** Keyed by the person and the kind: what was typed about one is never carried to another. */
export function PayrollQuestionCard({ month, view, question, rates, label, others, mayFinishLater, onAnswered, onLater }: {
  month: string; view: PayrollPersonView & { facts: PayrollFacts }; question: PayrollQuestion; rates: SettlementRates | null
  /** The line over the question: how many are left, or that this one is late. */ label: string; /** The others the same is asked about. */ others: string[]; mayFinishLater: boolean; onAnswered: (said: string) => Promise<void>; onLater: () => void
}) {
  const t = useTranslations("personnelPayroll"), p = useTranslations("payslip"), words = usePayslipWords(), refusal = usePayrollRefusal(), { facts, answers, currency, name } = view, { kind } = question
  const [mode, setMode] = useState<"ask" | "more" | "hand">("ask"), [busy, setBusy] = useState(false), [problem, setProblem] = useState<{ field: string | null; text: string } | null>(null)
  const [draft, setDraft] = useState<Record<string, string>>(() => ({ monthly: payField(facts.leave?.monthly ?? null), last: payField(leaveLast(facts)), earned: payField(facts.sick?.earned ?? null), excluded: String(facts.sick?.excluded ?? 0) }))
  const money = (cents: number) => words.money(cents, currency), symbol = getCurrencySymbol(currency), at = (field: string) => (problem?.field === field ? problem.text : null), set = (key: string, value: string) => { setDraft((current) => ({ ...current, [key]: value })); setProblem(null) }
  const typed = (key: string) => { const read = readPay(draft[key] ?? ""); return read.ok ? read.cents : null }

  const send = async (answer: unknown, ids = [view.id], common = false) => {
    setBusy(true); setProblem(null)
    const said = await askJson(`${PAYROLL_API}/answers`, "POST", { month, kind, heldId: question.heldId, ids, ...(common ? { common: true } : { answer }) })
    if (said.ok) { await onAnswered(common ? t("question.commonSaid", { count: (said.data as { answered: number }).answered }) : ""); return }
    // Answered by somebody else, or the timesheet has moved: what stands now is shown instead.
    if (said.body?.code === "MTM_ATTENDANCE_PAYROLL_ANSWERED" || said.body?.problem?.endsWith(":stale")) { await onAnswered(t("question.moved")); return }
    setBusy(false); setProblem(refusal(said.body))
  }
  const field = (key: string, label: string, options: { hint?: ReactNode; suffix?: string | null; mode?: "numeric" } = {}) => <div className="w-full min-w-0 max-w-[15rem] space-y-1"><label htmlFor={`payroll-${key}`} className="block text-sm font-semibold">{label}</label>
    <div className="relative"><Input id={`payroll-${key}`} data-testid={`payroll-field-${key}`} inputMode={options.mode ?? "decimal"} className={cn("min-h-12 rounded-xl text-base", options.suffix !== null && "pr-12", at(key) && PROBLEM_FIELD)} value={draft[key] ?? ""} disabled={busy} onChange={(event) => set(key, event.target.value)} />
      {options.suffix === null ? null : <span className="pointer-events-none absolute inset-y-0 right-3.5 grid place-items-center text-sm text-muted-foreground" aria-hidden="true">{options.suffix ?? symbol}</span>}</div>
    {at(key) ? <FieldProblem text={at(key)!} /> : options.hint ? <p className="text-xs text-muted-foreground">{options.hint}</p> : null}</div>
  const button = (text: ReactNode, act: () => void, testId: string, main = false) => <Button key={testId} type="button" variant={main ? undefined : "outline"} className="h-auto min-h-12 max-w-full whitespace-normal rounded-full px-5 py-2.5 text-[15px]" disabled={busy} data-testid={`payroll-answer-${testId}`} onClick={act}>{text}</Button>
  const row = (...buttons: ReactNode[]) => <div className="flex flex-wrap gap-2.5">{buttons}</div>
  /** The sum itself: where no rule gives one, or somebody knows better. */
  const byHand = (send_: (cents: string) => void, label: string, options: { back?: boolean; zero?: string } = {}) => <form className="space-y-3.5" onSubmit={(event) => { event.preventDefault(); send_(draft.cents ?? "") }}>{field("cents", label)}
    {row(<Button key="save" type="submit" className="min-h-12 rounded-full px-6 text-[15px]" disabled={busy} data-testid="payroll-answer-sum">{t("question.write")}</Button>, options.zero ? button(options.zero, () => send_("0"), "zero") : null, options.back ? <Button key="back" type="button" variant="ghost" className="min-h-12 rounded-full" disabled={busy} onClick={() => { setMode("ask"); setProblem(null) }}>{t("back")}</Button> : null)}</form>
  const handLink = <button key="hand" type="button" className={QUIET} disabled={busy} data-testid="payroll-by-hand" onClick={() => { setMode("hand"); setProblem(null) }}>{t("question.otherSum")}</button>

  let title: ReactNode, about: ReactNode = null, body: ReactNode
  const spans = (list: ReadonlyArray<{ from: string; to: string }>) => list.map((one) => words.span(one.from, one.to)).join(", ")
  if (kind === "salary") {
    title = t("question.salary.title", { name }); about = t("question.salary.about")
    body = <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); void send({ pay: draft.pay ?? "" }) }}>{field("pay", t("question.salary.field"))}<Button type="submit" className="min-h-12 rounded-full px-6 text-[15px]" disabled={busy} data-testid="payroll-answer-salary">{t("question.write")}</Button></form>
  } else if (kind === "absent") {
    const of = facts.absent.length
    title = facts.noMarks ? t("question.absent.noMarks", { name, count: of }) : t("question.absent.title", { name, days: words.days(facts.absent) }); about = t("question.absent.about", { count: of })
    body = row(button(t("question.absent.yes"), () => void send({ of, paid: true }), "yes", facts.noMarks), button(t("question.absent.no"), () => void send({ of, paid: false }), "no", !facts.noMarks), <Button key="fix" asChild variant="ghost" className="h-auto min-h-12 rounded-full text-[15px]"><Link href={`/mtm/attendance/timesheet?month=${month}`} prefetch={false}>{t("question.absent.fix")}</Link></Button>)
  } else if (kind === "leave") {
    // Without a working day in the month there is nothing to compare with, and the sum itself is asked for.
    const leave = facts.leave!, of = leave.days, lacks = leaveLacks(facts), monthly = typed("monthly"), last = typed("last"), cents = typed("cents"), known = leaveLast(facts)
    const due = monthly ? leaveByRule(facts, monthly, last !== null && last !== known ? last : undefined) : null, by = lacks === "norm" ? cents && { cents } : due && { monthly: monthly!, ...(last !== null && last !== known ? { last } : {}) }, counted = by ? leaveInHand(facts, answers, rates, by) : null
    title = t("question.leave.title", { name, days: spans(leave.spans) })
    about = lacks === "norm" ? t("question.leave.noNorm") : <>{due ? t("question.leave.about", { count: of, sum: money(due.cents) }) : null}{due && due.floor !== null ? <span className="mt-1 block text-sm" data-testid="payroll-leave-compared">{t("question.leave.compared", { average: money(due.average), floor: money(due.floor) })}</span> : null}{leave.monthly === null ? <span className="mt-1 block">{t("question.leave.unknown")}</span> : null}{lacks === "last" ? <span className="mt-1 block">{t("question.leave.unknownLast")}</span> : null}</>
    const answer = (given: string | null) => void send(lacks === "norm" ? { of, cents: draft.cents ?? "", given } : { of, monthly: draft.monthly, last: draft.last ?? "", given }), changed = draft.monthly !== payField(leave.monthly) || draft.last !== payField(known)
    body = <div className="space-y-4">{lacks === "norm" ? field("cents", t("question.leave.cents")) : leave.monthly === null || lacks === "last" || mode === "hand" || changed ? <div className="flex flex-wrap gap-3">{field("monthly", t("question.leave.monthly"), { hint: t("question.leave.monthlyHint") })}{field("last", t("question.leave.last"), { hint: t("question.leave.lastHint") })}</div> : null}
      {mode === "more" ? <form className="space-y-3.5" onSubmit={(event) => { event.preventDefault(); answer(draft.given ?? "") }}>{field("given", t("question.leave.given"), { hint: counted === null ? undefined : t("question.leave.givenHint", { sum: money(counted) }) })}{row(<Button key="save" type="submit" className="min-h-12 rounded-full px-6 text-[15px]" disabled={busy} data-testid="payroll-answer-given">{t("question.write")}</Button>, <Button key="back" type="button" variant="ghost" className="min-h-12 rounded-full" disabled={busy} onClick={() => setMode("ask")}>{t("back")}</Button>)}</form>
        : row(button(t("question.leave.before"), () => { set("given", draft.given ?? payField(counted)); setMode("more") }, "yes", true), button(t("question.leave.with"), () => answer(null), "no"), leave.monthly !== null && !lacks && !changed && mode === "ask" ? <button key="monthly" type="button" className={QUIET} disabled={busy} onClick={() => setMode("hand")}>{t("question.leave.change")}</button> : null)}</div>
  } else if (kind === "sick") {
    const sick = facts.sick!, of = sick.days, earned = typed("earned"), excluded = /^\d+$/.test((draft.excluded ?? "").trim()) ? Number(draft.excluded) : null, counted = sickByRule(facts, earned ?? 0, excluded ?? 0), refused = counted && "refused" in counted ? counted.refused : null, known = mode === "ask" && sick.earned !== null && sick.record && !refused && facts.salary !== null
    const state = sick.days - sick.companyDays
    title = t("question.sick.title", { name, days: spans(sick.spans) }); about = <>{t(state ? "question.sick.aboutState" : "question.sick.about", { count: sick.companyDays, state })}{refused === "before" ? <> {t("question.sick.before")}</> : null}</>
    const pay = () => void send({ of, by: "rule", earned: draft.earned ?? "", excluded: excluded ?? -1 })
    body = mode === "hand" || refused === "before" ? byHand((cents) => void send({ of, by: "hand", cents }), t("question.sick.sum"), { back: refused !== "before" })
      : mode === "more" ? <form className="space-y-3.5" onSubmit={(event) => { event.preventDefault(); pay() }}>
        <div className="flex flex-wrap gap-3">{field("earned", t("question.sick.earned"), { hint: t("question.sick.earnedHint", { from: words.monthYear(sick.quarters.from.slice(0, 7)), to: words.monthYear(sick.quarters.to.slice(0, 7)) }) })}{field("excluded", t("question.sick.excluded"), { suffix: null, mode: "numeric", hint: t("question.sick.excludedHint") })}</div>
        {counted && !("refused" in counted) && earned ? <p className="font-semibold" data-testid="payroll-counted">{t("question.sick.counted", { count: sick.companyDays, daily: money(counted.daily), sum: money(counted.cents) })}</p> : refused && earned ? <p className="text-sm text-destructive">{t(`problems.any.${refused}`)}</p> : null}
        {row(<Button key="pay" type="submit" className="min-h-12 rounded-full px-6 text-[15px]" disabled={busy} data-testid="payroll-answer-sick">{t("question.sick.pay")}</Button>, handLink)}</form>
      : <div className="space-y-3">{row(button(known && counted && !("refused" in counted) ? t("question.sick.yesSum", { sum: money(counted.cents) }) : t("question.sick.yes"), () => (known ? pay() : setMode("more")), "yes", true), button(t("question.sick.no"), () => void send({ of, by: "none" }), "no"), known ? <button key="more" type="button" className={QUIET} disabled={busy} data-testid="payroll-sick-more" onClick={() => setMode("more")}>{t("question.sick.how")}</button> : null)}
        {!sick.record ? <p className="text-sm text-muted-foreground">{t("question.sick.record")}</p> : null}</div>
  } else if (kind === "other") {
    const of = facts.other!.days
    title = t("question.other.title", { name, days: spans(facts.other!.spans) }); about = t("question.other.about", { count: of })
    body = byHand((cents) => void send({ of, cents }), t("question.other.sum"), { zero: t("question.other.zero") })
  } else if (kind === "overtime" || kind === "offday" || kind === "night") {
    const minutes = facts[kind].minutes, hours = words.hours(minutes), priced = (cents: number | null) => (cents === null ? "" : money(cents))
    if (mode === "hand") body = byHand((cents) => void send({ of: minutes, by: "hand", cents }), t("lines.sum"), { back: true })
    if (kind === "overtime") {
      const agreed = facts.overtime.agreed >= minutes && minutes > 0
      title = t("question.overtime.title", { name, hours }); about = agreed ? t("question.overtime.agreed") : t("question.overtime.about")
      body ??= row(facts.salary === null ? null : button(t("question.overtime.yes", { sum: priced(overtimeByRule(facts)) }), () => void send({ of: minutes, by: "rule" }), "yes", true), button(t("question.overtime.no"), () => void send({ of: minutes, by: "none" }), "no"), handLink)
    } else if (kind === "offday") {
      const counted = offdayByRule(facts)
      title = t("question.offday.title", { name, hours, days: words.days(facts.offday.dates) }); about = t("question.offday.about")
      body ??= row(counted ? button(t("question.offday.yes", { sum: priced(counted.cents) }), () => void send({ of: minutes, by: "rule" }), "yes", true) : null, button(t("question.offday.no"), () => void send({ of: minutes, by: "none" }), "no"), handLink)
    } else {
      title = t("question.night.title", { name, hours }); about = t("question.night.about")
      body ??= row(...(facts.salary === null ? [] : NIGHT_RATES.map((rate) => button(t(`question.night.rate${rate}`, { sum: priced(nightByRule(facts, rate)) }), () => void send({ of: minutes, by: "rule", rate }), `rate-${rate}`, rate === 20))), button(t("question.night.no"), () => void send({ of: minutes, by: "none" }), "no"), handLink)
    }
  } else if (kind === "held") {
    title = t("question.held.title", { name, held: view.standing.held.find((one) => one.id === question.heldId)?.name ?? "" }); about = t("question.held.about")
    body = byHand((cents) => void send({ cents }), t("lines.sum"), { zero: t("question.held.zero") })
  } else {
    title = t("question.taxes.title", { name }); about = t("question.taxes.about", { gross: money(view.result.gross) })
    body = <form className="space-y-3.5" onSubmit={(event) => { event.preventDefault(); void send(Object.fromEntries(TAX_LINES.map((one) => [one, draft[one] ?? ""]))) }}><div className="flex flex-wrap gap-3">{TAX_LINES.map((one) => <div key={one} className="w-full max-w-[15rem]">{field(one, p(`lines.${one}`))}</div>)}</div>{row(<Button key="save" type="submit" className="min-h-12 rounded-full px-6 text-[15px]" disabled={busy} data-testid="payroll-answer-taxes">{t("question.write")}</Button>)}</form>
  }
  const common = others.length >= 2 && commonAnswer(kind, facts) ? t.has(`question.common.${kind}`) : false
  return <QuestionFrame testId="payroll-question" picture={PICTURE[kind]} left={label} title={title} about={about}
    foot={common || mayFinishLater ? <>{common ? <button type="button" className={QUIET} disabled={busy} data-testid="payroll-common" onClick={() => void send(undefined, [view.id, ...others], true)}>{t(`question.common.${kind as "absent"}`, { count: others.length + 1 })}</button> : null}{mayFinishLater ? <button type="button" className={cn(QUIET, "ml-auto text-muted-foreground dark:text-muted-foreground")} disabled={busy} data-testid="payroll-later" onClick={onLater}>{t("question.later")}</button> : null}</> : undefined}>
    {facts.salary === null && (kind === "overtime" || kind === "offday" || kind === "night" || kind === "sick") ? <p className="mb-3 text-sm text-muted-foreground">{t("question.salaryFirst")}</p> : null}
    {body}{problem && !problem.field ? <p className="mt-3 text-sm font-medium text-destructive" role="alert" data-testid="payroll-question-error">{problem.text}</p> : problem && problem.field && !["pay", "monthly", "last", "given", "earned", "excluded", "cents", ...TAX_LINES].includes(problem.field) ? <p className="mt-3 text-sm font-medium text-destructive" role="alert">{problem.text}</p> : null}
  </QuestionFrame>
}
