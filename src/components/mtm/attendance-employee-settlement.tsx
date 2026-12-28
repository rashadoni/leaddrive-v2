"use client"

/**
 * An employee's card → «İşdən çıxma» → «Son haqq-hesab» (owner 2026-12-25, step 2 of docs/module-plans/hr-pay-and-orders.md):
 * what the person who leaves is paid. On the left — what the CRM took, in sentences, each with «Dəyiş»; on the right — the
 * receipt, counted while anything is changed, by the same functions the server saves and the sheet prints by
 * (src/lib/mtm/final-settlement.ts).
 *
 * What the CRM cannot know is asked as a question, and what is missing is said at its own place. Any sum may be written by
 * hand. Nothing is kept until «Yadda saxla»; until then the accountant's sheet has empty lines.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Pencil, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Notice, Picture, useDay, type DocumentPicture } from "@/components/mtm/attendance-document-parts"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { FieldProblem, PROBLEM_FIELD, jumpToProblem } from "@/components/contracts/field-problem"
import { getCurrencySymbol } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { payField, payText } from "@/lib/mtm/positions"
import {
  calculateSettlement, cutTerms, dayText, earlierLeaveYear, HAND_LINES, noticeGap, readSettlementInput, SETTLEMENT_NAME_MAX, SETTLEMENT_ROWS_MAX, yearsWith,
  type HandLine, type SettlementDraft, type SettlementHow, type SettlementLine, type SettlementProblem,
} from "@/lib/mtm/final-settlement"
import type { SettlementPage } from "@/lib/mtm/final-settlement-store"

type PartKey = "month" | "leave" | "average" | "cut" | "other" | "tax"
const TAX_LINES: readonly string[] = ["incomeTax", "social", "unemployment", "medical"]
/** The part of the form a problem lives in; a sum written by hand lives on the receipt. */
const partOf = (field: string): PartKey | null => {
  const [root] = field.split(".")
  if (["salary", "monthDays", "workedDays"].includes(root)) return "month"
  if (["leave", "overusedDays", "overusedHeld"].includes(root)) return "leave"
  if (["months", "daily"].includes(root)) return "average"
  if (["average", "noticePaid"].includes(root)) return "cut"
  if (["extra", "held"].includes(root)) return "other"
  return root === "paidOn" ? "tax" : null
}
const idOf = (field: string) => `settle-${field.replaceAll(".", "-")}`
/** Wrong the moment it is typed; what is only missing waits until somebody tries to save. */
const loud = (problem: SettlementProblem) => problem.what !== "required"

/** What the CRM took, said in words, and the fields behind «Dəyiş». */
function Part({ picture, title, open, onToggle, says, children, testId }: { picture: DocumentPicture; title: string; open: boolean; onToggle: () => void; says: ReactNode; children: ReactNode; testId: string }) {
  const t = useTranslations("personnelSettlement")
  return <section className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 py-5" data-testid={testId} data-open={open || undefined}>
    <Picture name={picture} className="h-11 w-11" />
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-x-3"><h4 className="text-base font-bold leading-snug">{title}</h4>
        <Button type="button" variant="ghost" size="sm" className="-mr-2 min-h-10 shrink-0 rounded-full px-3 text-orange-700 dark:text-orange-300" aria-expanded={open} onClick={onToggle} data-testid={`${testId}-change`}>{t(open ? "done" : "change")}</Button></div>
      <div className="space-y-1 text-[15px]">{says}</div>
      {open ? <div className="mt-4 space-y-4">{children}</div> : null}
    </div>
  </section>
}

export function EmployeeSettlement({ url, printUrl, onSaved }: { url: string; printUrl: string; onSaved: () => void }) {
  const t = useTranslations("personnelSettlement"), locale = useLocale(), when = useDay()
  const [page, setPage] = useState<SettlementPage | null>(null), [failed, setFailed] = useState(false), [draft, setDraft] = useState<SettlementDraft | null>(null), [touched, setTouched] = useState(false)
  const [open, setOpen] = useState<ReadonlySet<PartKey>>(new Set()), [byHand, setByHand] = useState<HandLine | null>(null), [tried, setTried] = useState(false), [busy, setBusy] = useState(false)
  const [tell, setTell] = useState<{ tone: "ok" | "error"; text: string } | null>(null)

  const take = useCallback((answer: Awaited<ReturnType<typeof askJson>>) => {
    if (!answer.ok) { setFailed(true); return }
    const next = answer.data as SettlementPage
    setPage(next); setDraft(next.saved?.draft ?? next.draft); setTouched(false); setTried(false); setFailed(false); setByHand(null)
  }, [])
  const load = useCallback(async () => take(await askJson(url)), [take, url])
  useEffect(() => {
    let gone = false
    void askJson(url).then((answer) => { if (!gone) take(answer) })
    return () => { gone = true }
  }, [take, url])
  const counted = useMemo(() => {
    if (!page || !draft) return null
    const { input, problems } = readSettlementInput(draft, page.exit, page.currency)
    return { input, problems, result: calculateSettlement(input, page.exit) }
  }, [draft, page])

  if (failed) return <Notice tone="error" testId="settlement-failed">{t("loadFailed")} <button type="button" className="font-semibold underline" onClick={() => void load()}>{t("retry")}</button></Notice>
  if (!page || !draft || !counted) return <p role="status" className="py-4 text-muted-foreground">{t("loading")}</p>

  const { input, problems, result } = counted, gap = noticeGap(page.exit), symbol = getCurrencySymbol(page.currency)
  const money = (cents: number | null) => (cents === null ? "—" : `${payText(cents, locale)} ${symbol}`), num = (value: number) => (locale === "en" ? dayText(value).replace(",", ".") : dayText(value))
  const set = (next: Partial<SettlementDraft>) => { setDraft((current) => (current ? { ...current, ...next } : current)); setTouched(true); setTell(null) }
  const toggle = (part: PartKey) => setOpen((current) => { const next = new Set(current); if (!next.delete(part)) next.add(part); return next })
  const show = (part: PartKey) => setOpen((current) => new Set(current).add(part))
  const problemAt = (field: string) => problems.find((one) => one.field === field && (tried || loud(one))) ?? null
  const problemText = (problem: SettlementProblem | null) => { if (!problem) return null; const key = `problems.${problem.field.split(".")[0]}.${problem.what}`; return t.has(key) ? t(key) : t(`problems.any.${problem.what}`) }
  const wrong = (part: PartKey) => problems.some((one) => partOf(one.field) === part && (tried || loud(one)))
  const isOpen = (part: PartKey) => open.has(part) || wrong(part)

  const field = (name: string, label: string, value: string, onChange: (value: string) => void, options: { type?: string; hint?: ReactNode; suffix?: string; wide?: boolean } = {}) => {
    const problem = problemText(problemAt(name))
    return <div className={cn("min-w-0 space-y-1.5", options.wide ? "" : "max-w-xs")}><label htmlFor={idOf(name)} className="block text-sm font-semibold">{label}</label>
      <div className="relative"><Input id={idOf(name)} type={options.type ?? "text"} inputMode={options.type ? undefined : "decimal"} className={cn("min-h-12 rounded-xl text-base", options.suffix && "pr-14", problem && PROBLEM_FIELD)} value={value} disabled={busy} onChange={(event) => onChange(event.target.value)} />
        {options.suffix ? <span className="pointer-events-none absolute inset-y-0 right-3.5 grid place-items-center text-sm text-muted-foreground" aria-hidden="true">{options.suffix}</span> : null}</div>
      {problem ? <FieldProblem text={problem} /> : options.hint ? <p className="text-xs text-muted-foreground">{options.hint}</p> : null}</div>
  }
  /** Two answers to one question; neither is chosen for the person. */
  const choice = (name: string, question: ReactNode, value: boolean | null, answers: [yes: string, no: string], onChoose: (value: boolean) => void) => {
    const problem = problemText(problemAt(name))
    return <div id={idOf(name)} tabIndex={-1} className={cn("space-y-3 rounded-2xl bg-muted/60 p-4 outline-none", problem && "ring-2 ring-destructive/40")}><p className="text-[15px] font-semibold">{question}</p>
      <div className="flex flex-wrap gap-2">{([true, false] as const).map((one) => <button key={String(one)} type="button" aria-pressed={value === one} disabled={busy} data-testid={`${idOf(name)}-${one ? "yes" : "no"}`} onClick={() => onChoose(one)}
        className={cn("min-h-11 rounded-full border-2 bg-card px-5 text-[15px] font-semibold", value === one ? "border-orange-600 text-orange-700 dark:text-orange-300" : "border-border hover:border-foreground/40")}>{answers[one ? 0 : 1]}</button>)}</div>
      {problem ? <FieldProblem text={problem} /> : null}</div>
  }
  const quiet = (text: ReactNode, key?: string) => <p key={key} className="text-sm text-muted-foreground">{text}</p>

  const save = async (body: Record<string, unknown>, said: string) => {
    setBusy(true); setTell(null)
    const answer = await askJson(url, "POST", { ...body, version: page.version })
    setBusy(false)
    if (!answer.ok) {
      const code = answer.body?.code ?? ""
      setTell({ tone: "error", text: t(t.has(`errors.${code}`) ? `errors.${code}` : "errors.failed") })
      return
    }
    await load(); setOpen(new Set()); setTell({ tone: "ok", text: said }); onSaved()
  }
  const submit = () => {
    if (busy) return
    setTried(true)
    const [first] = problems
    if (first) {
      const part = partOf(first.field)
      if (part) show(part)
      window.setTimeout(() => jumpToProblem(idOf(first.field)), 60)
      return
    }
    void save({ draft }, t("saved"))
  }

  // ── What the CRM took ──────────────────────────────────────────────────────────────────────────────────────
  const { away, ahead, taken } = page.last, days = (count: number) => t("days", { count, text: num(count) })
  const missed = (["leave", "sick", "absent"] as const).filter((one) => away[one] > 0).map((one) => t(`month.${one}`, { count: away[one] }))
  const monthPart = <Part key="month" picture="salary" title={t("month.title", { month: when.month(page.last.month) })} open={isOpen("month")} onToggle={() => toggle("month")} testId="settlement-month" says={<>
    <p>{input.salary !== null && input.monthDays !== null && input.workedDays !== null ? t("month.says", { worked: num(input.workedDays), of: num(input.monthDays), salary: money(input.salary) }) : t("month.unknown")}</p>
    {missed.length ? quiet(t("month.missed", { list: missed.join(", ") })) : null}{ahead ? quiet(t("month.ahead", { count: ahead })) : null}
    {taken && !draft.extra.some((one) => one.name === taken.name) ? <div className="space-y-2 pt-2" data-testid="settlement-taken"><p>{t("month.taken", { count: taken.days, sum: money(taken.cents) })}</p><Button type="button" variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal rounded-full" disabled={busy || draft.extra.length >= SETTLEMENT_ROWS_MAX} data-testid="settlement-taken-add" onClick={() => set({ extra: [...draft.extra, { name: taken.name, cents: payField(taken.cents), taxed: true }] })}><Plus className="mr-1.5 h-4 w-4 shrink-0" aria-hidden="true" />{t("month.takenAdd")}</Button></div> : null}</>}>
    <div className="grid items-start gap-4 sm:grid-cols-3">{field("salary", t("month.salary"), draft.salary, (salary) => set({ salary }), { suffix: symbol })}{field("workedDays", t("month.worked"), draft.workedDays, (workedDays) => set({ workedDays }))}{field("monthDays", t("month.of"), draft.monthDays, (monthDays) => set({ monthDays }))}</div>
    {quiet(t("month.hint"))}</Part>

  const leaveDays = input.leave.reduce((sum, one) => sum + (one.days ?? 0), 0), spare = page.leave.years.at(-1)?.spare ?? 0, overused = (input.overusedDays ?? 0) > 0
  const [oldest] = draft.leave, earlier = !page.leave.known && oldest ? earlierLeaveYear(page.exit.hiredOn, oldest.from) : null
  const yearText = (from: string, to: string) => t("leave.year", { from: when.full(from), to: when.full(to) })
  const leavePart = <Part key="leave" picture="leave" title={t("leave.title")} open={isOpen("leave")} onToggle={() => toggle("leave")} testId="settlement-leave" says={<>
    <p>{input.leave.some((one) => one.days === null) ? t("leave.unknown") : leaveDays > 0 ? t("leave.says", { days: days(leaveDays) }) : t("leave.none")}</p>
    {input.leave.length > 1 && !isOpen("leave") ? <ul className="m-0 list-none space-y-0.5 p-0 text-sm text-muted-foreground">{input.leave.map((one) => <li key={one.from}>{yearText(one.from, one.to)}: {one.days === null ? "—" : days(one.days)}</li>)}</ul> : null}
    {spare > 0 ? quiet(t("leave.spare", { count: spare })) : null}
    {overused ? <div className="pt-2">{choice("overusedHeld", t("leave.overused", { days: days(input.overusedDays!) }), draft.overusedHeld, [t("leave.hold"), t("leave.forgive")], (overusedHeld) => set({ overusedHeld }))}</div> : null}</>}>
    {draft.leave.map((one, index) => { const about = page.leave.years.find((year) => year.from === one.from); return <div key={one.from}>{field(`leave.${index}`, yearText(one.from, one.to), one.days, (value) => set({ leave: draft.leave.map((row, at) => (at === index ? { ...row, days: value } : row)) }), { hint: about && about.months < 12 ? t("leave.months", { count: about.months, days: num(about.earned) }) : undefined })}</div> })}
    {earlier ? <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy || draft.leave.length >= SETTLEMENT_ROWS_MAX} data-testid="settlement-leave-earlier" onClick={() => set({ leave: [earlier, ...draft.leave] })}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{yearText(earlier.from, earlier.to)}</Button> : null}
    {quiet(t(page.leave.known ? "leave.hint" : "leave.hintUnknown"))}
  </Part>

  const needsAverage = leaveDays > 0 || overused || input.leave.some((one) => one.days === null), used = draft.months.filter((one) => !one.skip), empty = used.filter((one) => !one.cents.trim())
  const averagePart = needsAverage ? <Part key="average" picture="certificate" title={t("average.title")} open={isOpen("average")} onToggle={() => toggle("average")} testId="settlement-average" says={
    result.average?.monthly != null ? <><p>{t("average.says", { count: result.average.months, monthly: money(result.average.monthly), daily: money(result.average.daily) })}</p></> : used.length ? <p>{t("average.missing", { count: empty.length })}</p> : <p>{t("average.none")}</p>}>
    {used.length ? null : field("daily", t("average.daily"), draft.daily, (daily) => set({ daily }), { suffix: symbol })}
    {draft.months.length ? <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">{draft.months.map((one, index) => {
      const about = page.months.find((row) => row.month === one.month), change = (next: Partial<(typeof draft.months)[number]>) => set({ months: draft.months.map((row, at) => (at === index ? { ...row, ...next } : row)) }), name = `months.${one.month}`, problem = problemText(problemAt(name))
      return <li key={one.month} className={cn("min-w-0 rounded-2xl border p-3", one.skip && "bg-muted/50")} data-testid="settlement-average-month">
        <div className="flex items-center justify-between gap-2"><label htmlFor={idOf(name)} className="text-sm font-semibold first-letter:uppercase">{when.month(one.month)}</label>
          <button type="button" className="min-h-9 shrink-0 whitespace-nowrap rounded-full px-2 text-sm font-medium text-orange-700 underline-offset-4 hover:underline dark:text-orange-300" disabled={busy} onClick={() => change({ skip: !one.skip })}>{t(one.skip ? "average.count" : "average.skip")}</button></div>
        {one.skip ? <p className="py-3 text-sm text-muted-foreground">{t("average.skipped")}</p> : <Input id={idOf(name)} inputMode="decimal" className={cn("mt-1 min-h-11 rounded-xl text-base", problem && PROBLEM_FIELD)} value={one.cents} disabled={busy} onChange={(event) => change({ cents: event.target.value })} />}
        {problem ? <FieldProblem text={problem} /> : null}
        {about?.sick ? quiet(t("average.sick", { count: about.sick })) : null}{about?.unpaid ? quiet(t("average.unpaid", { count: about.unpaid })) : null}
        {one.skip ? null : about?.bonuses.map((bonus) => quiet(t("average.bonus", { number: bonus.number, sum: money(bonus.cents) }), bonus.number))}</li> })}</ul> : null}
    {empty.length && draft.salary.trim() ? <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} data-testid="settlement-fill" onClick={() => set({ months: draft.months.map((one) => (one.skip || one.cents.trim() ? one : { ...one, cents: draft.salary })) })}>{t("average.fill", { salary: draft.salary })}</Button> : null}
    {quiet(t("average.hint"))}</Part> : null

  const terms = gap ? cutTerms(yearsWith(page.exit)) : null
  const cutPart = gap && terms ? <Part key="cut" picture="exit" title={t("cut.title")} open={isOpen("cut")} onToggle={() => toggle("cut")} testId="settlement-cut" says={<>
    <p>{t("cut.says", { years: yearsWith(page.exit), times: num(terms.severance / 10), average: money(input.average) })}</p>{quiet(gap.left ? t("cut.short", { due: gap.due, given: gap.given }) : t("cut.enough", { due: gap.due }))}
    {gap.left ? <div className="pt-2">{choice("noticePaid", t("cut.ask", { count: gap.left }), draft.noticePaid, [t("cut.paid"), t("cut.notPaid")], (noticePaid) => set({ noticePaid }))}</div> : null}</>}>
    {field("average", t("cut.average"), draft.average, (average) => set({ average }), { suffix: symbol, hint: t("cut.averageHint") })}</Part> : null

  const rows = draft.extra.length + draft.held.length
  const row = (list: "extra" | "held", index: number) => {
    const one = draft[list][index], change = (next: Record<string, unknown>) => set({ [list]: draft[list].map((item, at) => (at === index ? { ...item, ...next } : item)) }), name = problemText(problemAt(`${list}.${index}.name`)), sum = problemText(problemAt(`${list}.${index}.cents`))
    return <div key={`${list}-${index}`} className="rounded-2xl border p-3" data-testid={`settlement-${list}`}><div className="flex items-start gap-2">
      <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[minmax(0,1fr)_9rem]">
        <div className="min-w-0"><Input id={idOf(`${list}.${index}.name`)} aria-label={t("other.name")} placeholder={t(list === "held" ? "other.heldExample" : "other.extraExample")} maxLength={SETTLEMENT_NAME_MAX} className={cn("min-h-11 rounded-xl text-base", name && PROBLEM_FIELD)} value={one.name} disabled={busy} onChange={(event) => change({ name: event.target.value })} />{name ? <FieldProblem text={name} /> : null}</div>
        <div className="min-w-0"><Input id={idOf(`${list}.${index}.cents`)} aria-label={t("other.sum")} placeholder={t("other.sum")} inputMode="decimal" className={cn("min-h-11 rounded-xl text-base", sum && PROBLEM_FIELD)} value={one.cents} disabled={busy} onChange={(event) => change({ cents: event.target.value })} />{sum ? <FieldProblem text={sum} /> : null}</div></div>
      <Button type="button" variant="ghost" className="h-11 w-11 shrink-0 rounded-full p-0 text-muted-foreground" aria-label={t("other.remove", { name: one.name || t("other.sum") })} disabled={busy} onClick={() => set({ [list]: draft[list].filter((_, at) => at !== index) })}><X className="h-4 w-4" aria-hidden="true" /></Button></div>
      {"taxed" in one ? <label className="mt-2 flex min-h-10 items-center gap-2.5 text-sm"><input type="checkbox" className="h-5 w-5 accent-orange-600" checked={one.taxed} disabled={busy} onChange={(event) => change({ taxed: event.target.checked })} />{t("other.taxed")}</label> : null}</div>
  }
  const added = [...draft.extra.map((one) => [one, ""] as const), ...draft.held.map((one) => [one, "− "] as const)].map(([one, sign]) => `${one.name || "…"}${one.cents.trim() ? `: ${sign}${one.cents} ${symbol}` : ""}`)
  const otherPart = <Part key="other" picture="bonus" title={t("other.title")} open={isOpen("other")} onToggle={() => toggle("other")} testId="settlement-other" says={<p>{rows ? added.join("; ") : t("other.none")}</p>}>
    {draft.extra.map((_, index) => row("extra", index))}{draft.held.map((_, index) => row("held", index))}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy || draft.held.length >= SETTLEMENT_ROWS_MAX} data-testid="settlement-add-advance" onClick={() => set({ held: [...draft.held, { name: t("other.advance"), cents: "" }] })}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("other.addAdvance")}</Button>
      <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy || draft.held.length >= SETTLEMENT_ROWS_MAX} onClick={() => set({ held: [...draft.held, { name: "", cents: "" }] })}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("other.addHeld")}</Button>
      <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy || draft.extra.length >= SETTLEMENT_ROWS_MAX} data-testid="settlement-add-extra" onClick={() => set({ extra: [...draft.extra, { name: "", cents: "", taxed: true }] })}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("other.addExtra")}</Button></div>
    {quiet(t("other.hint"))}</Part>

  const crmTaxes = input.taxes === "private"
  const taxPart = <Part key="tax" picture="contract" title={t("tax.title")} open={isOpen("tax")} onToggle={() => toggle("tax")} testId="settlement-tax" says={<p>{crmTaxes ? t("tax.says", { year: input.paidOn.slice(0, 4), job: t(input.mainJob ? "tax.main" : "tax.second") }) : t(result.notes.includes("yearUnknown") ? "tax.yearUnknown" : page.currency !== "AZN" ? "tax.currency" : "tax.byHand", { year: input.paidOn.slice(0, 4) })}</p>}>
    <div className="flex flex-wrap gap-2">{(["private", "hand"] as const).map((one) => <button key={one} type="button" aria-pressed={input.taxes === one} disabled={busy || (one === "private" && page.currency !== "AZN")} data-testid={`settlement-taxes-${one}`} onClick={() => set({ taxes: one, ...(one === "private" ? { hand: Object.fromEntries(Object.entries(draft.hand).filter(([line]) => !TAX_LINES.includes(line))) } : {}) })}
      className={cn("min-h-11 rounded-full border-2 px-5 text-left text-[15px] font-semibold disabled:opacity-50", input.taxes === one ? "border-orange-600 text-orange-700 dark:text-orange-300" : "border-border hover:border-foreground/40")}>{t(`tax.${one}`)}</button>)}</div>
    {field("paidOn", t("tax.paidOn"), draft.paidOn, (paidOn) => set({ paidOn }), { type: "date", hint: t("tax.paidOnHint") })}
    {crmTaxes ? <label className="flex min-h-11 items-start gap-2.5 text-[15px]"><input type="checkbox" className="mt-0.5 h-5 w-5 accent-orange-600" checked={draft.mainJob} disabled={busy} onChange={(event) => set({ mainJob: event.target.checked })} /><span>{t("tax.mainJob")}</span></label> : null}</Part>

  // ── The receipt ────────────────────────────────────────────────────────────────────────────────────────────
  const howText = (how: SettlementHow | null) => {
    if (!how) return null
    if (how.kind === "salary") return t("how.salary", { salary: money(how.salary), of: num(how.of), worked: num(how.worked) })
    if (how.kind === "leave" || how.kind === "overused") return how.monthly === null ? t("how.leave", { days: days(how.days), daily: money(how.daily) }) : t("how.leaveMonth", { days: days(how.days), monthly: money(how.monthly), of: num(30.4) })
    return how.kind === "severance" ? t("how.severance", { times: num(how.times), average: money(how.average) }) : t("how.notice", { times: num(how.times), average: money(how.average), left: how.left, due: how.due })
  }
  const lineName = (line: SettlementLine) => line.name ?? (line.key.startsWith("leave.") ? t("lines.leave") : t(`lines.${line.key as HandLine}`)), manyYears = result.lines.filter((line) => line.key.startsWith("leave.")).length > 1
  // The work year is said before the average is known too: two lines «Məzuniyyət —» would not tell one from the other.
  const yearOf = (one: SettlementLine) => (one.key.startsWith("leave.") ? input.leave.find((year) => `leave.${year.from}` === one.key) ?? null : null)
  const line = (one: SettlementLine) => {
    const mayWrite = (HAND_LINES as readonly string[]).includes(one.key), key = one.key as HandLine, ownTax = !crmTaxes && TAX_LINES.includes(one.key), writing = mayWrite && (byHand === key || ownTax), problem = writing ? problemText(problemAt(`hand.${key}`)) : null
    const without = () => Object.fromEntries(Object.entries(draft.hand).filter(([name]) => name !== key))
    return <li key={one.key} className="py-2.5" data-testid={`settlement-line-${one.key.split(".")[0]}`}>
      <div className="flex items-center justify-between gap-3"><div className="min-w-0"><p className="break-words text-[15px] leading-snug">{lineName(one)}{manyYears && yearOf(one) ? <span className="text-muted-foreground"> · {yearText(yearOf(one)!.from, yearOf(one)!.to)}</span> : null}</p>
        {one.hand && !ownTax ? <p className="text-xs font-medium text-orange-700 dark:text-orange-300">{t("byHand")}</p> : howText(one.how) ? <p className="text-xs text-muted-foreground">{howText(one.how)}</p> : null}</div>
        <div className="flex shrink-0 items-center gap-1">{writing ? <Input id={idOf(`hand.${key}`)} aria-label={lineName(one)} inputMode="decimal" className={cn("h-10 w-28 rounded-xl text-right text-base", problem && PROBLEM_FIELD)} value={draft.hand[key] ?? ""} disabled={busy} onChange={(event) => set({ hand: { ...draft.hand, [key]: event.target.value } })} />
          : <span className="whitespace-nowrap text-[15px] font-semibold tabular-nums">{one.section === "paid" ? money(one.cents) : one.cents === null ? "—" : `− ${money(one.cents)}`}</span>}
          {mayWrite && !ownTax ? writing || one.hand ? <Button type="button" variant="ghost" className="h-9 w-9 rounded-full p-0 text-muted-foreground" aria-label={t("byItself", { name: lineName(one) })} title={t("byItself", { name: lineName(one) })} disabled={busy} onClick={() => { set({ hand: without() }); setByHand(null) }}><X className="h-4 w-4" aria-hidden="true" /></Button>
            : <Button type="button" variant="ghost" className="h-9 w-9 rounded-full p-0 text-muted-foreground" aria-label={t("write", { name: lineName(one) })} title={t("write", { name: lineName(one) })} disabled={busy} data-testid={`settlement-write-${key}`} onClick={() => { set({ hand: { ...draft.hand, [key]: payField(one.cents) } }); setByHand(key) }}><Pencil className="h-3.5 w-3.5" aria-hidden="true" /></Button> : null}</div></div>
      {problem ? <FieldProblem text={problem} /> : null}</li>
  }
  const of = (section: SettlementLine["section"]) => result.lines.filter((one) => one.section === section)
  const total = (label: string, cents: number | null, testId: string) => <p className="flex items-baseline justify-between gap-3 border-t border-foreground/25 py-2.5 text-[15px] font-bold"><span>{label}</span><span className="whitespace-nowrap tabular-nums" data-testid={testId}>{money(cents)}</span></p>
  const kept = Boolean(page.saved) && !touched, notes = result.notes.filter((one) => one !== "yearUnknown" && one !== "taxesByHand" && one !== "averageUnknown")
  const receipt = <aside className="min-w-0 self-start rounded-3xl border bg-card p-5 shadow-sm @[56rem]:sticky @[56rem]:top-4" data-testid="settlement-receipt" aria-label={t("receipt")}>
    <h4 className="text-base font-bold">{t("receipt")}</h4>
    <ul className="m-0 mt-2 list-none divide-y p-0">{of("paid").map(line)}</ul>{total(t("gross"), result.gross, "settlement-gross")}
    <ul className="m-0 list-none divide-y p-0">{of("withheld").map(line)}</ul>{total(t("withheld"), result.withheld, "settlement-withheld")}
    {of("held").length ? <ul className="m-0 list-none divide-y p-0">{of("held").map(line)}</ul> : null}
    <div className="mt-1 rounded-2xl border-2 border-orange-600 px-4 py-3.5"><p className="text-sm font-semibold">{t("net")}</p><p className="text-2xl font-extrabold tabular-nums" data-testid="settlement-net" aria-live="polite">{money(result.net)}</p></div>
    {problems.length ? <button type="button" className={cn("mt-3 min-h-10 text-left text-sm font-semibold underline-offset-4 hover:underline", tried ? "text-destructive" : "text-orange-700 dark:text-orange-300")} onClick={submit} data-testid="settlement-left">{t("left", { count: problems.length })}</button> : null}
    {notes.map((one) => <div key={one} className="mt-3"><Notice tone="warn" testId={`settlement-note-${one}`}>{t(`notes.${one}`)}</Notice></div>)}
    <p className="mt-3 text-xs text-muted-foreground">{t("check")}</p>
    {kept && page.saved ? <p className="mt-3 text-sm" data-testid="settlement-kept">{t("keptBy", { name: page.saved.by ?? "", date: when.day(page.saved.on) })}</p> : null}
    <div className="mt-4 flex flex-wrap gap-2">
      {kept ? <Button asChild className="min-h-12 rounded-full px-6"><a href={printUrl} target="_blank" rel="noopener" data-testid="settlement-print">{t("print")}</a></Button> : <Button type="button" className="min-h-12 rounded-full px-6" disabled={busy} data-testid="settlement-save" onClick={submit}>{t(busy ? "saving" : "save")}</Button>}
      {touched && page.saved ? <Button type="button" variant="ghost" className="min-h-12 rounded-full" disabled={busy} onClick={() => { setDraft(page.saved!.draft); setTouched(false); setTried(false); setByHand(null) }}>{t("undo")}</Button> : null}
      {kept ? <Button type="button" variant="ghost" className="min-h-12 rounded-full text-rose-700 dark:text-rose-300" disabled={busy} data-testid="settlement-clear" onClick={() => void save({ clear: true }, t("clearedDone"))}>{t("clear")}</Button> : null}</div>
  </aside>

  return <div className="@container" data-testid="settlement">
    {tell ? <div className="mb-3"><Notice tone={tell.tone} testId="settlement-tell">{tell.text}</Notice></div> : null}
    {page.saved?.stale && !touched ? <div className="mt-2 flex flex-wrap items-center gap-3 rounded-2xl border border-l-4 border-l-amber-500 px-4 py-3" data-testid="settlement-stale"><p className="min-w-0 flex-[1_1_16rem] text-[15px]">{t("stale")}</p>
      <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={busy} data-testid="settlement-refresh" onClick={() => set({ ...page.draft, held: draft.held, overusedHeld: draft.overusedHeld, noticePaid: draft.noticePaid, mainJob: draft.mainJob, taxes: draft.taxes, hand: draft.taxes === "hand" ? Object.fromEntries(Object.entries(draft.hand).filter(([name]) => TAX_LINES.includes(name))) : {} })}>{t("refresh")}</Button></div> : null}
    <div className="grid gap-x-8 gap-y-5 @[56rem]:grid-cols-[minmax(0,1fr)_minmax(0,25rem)]">
      <div className="min-w-0 divide-y">{[monthPart, leavePart, averagePart, cutPart, otherPart, taxPart]}</div>
      {receipt}
    </div>
  </div>
}
