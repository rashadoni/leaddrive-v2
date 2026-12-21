"use client"

/**
 * Finance → «ƏDV» (owner 2026-12-21, mockup docs/mockups/vat: «Давай»). One answer first — how much VAT to pay for the
 * month and why — then what only a person can say, then the figures by the lines of the official form. The screen adds
 * nothing up: every figure is the server's (lib/finance/vat). Nothing is sent to e-Taxes from here.
 */
import { useMemo, useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { AlertTriangle, Check, CircleHelp, Clock, Copy, Download, FileSpreadsheet, RotateCcw, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { FieldProblem } from "@/components/contracts/field-problem"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { typedNumber } from "@/lib/clm/contract-documents"
import { formatDate } from "@/lib/format-date"
import { FinanceApiError, useFinanceAccess, useVat, useVatAction, useVatTieMany, type VatAction } from "@/lib/finance/hooks"
import { lastDay, nextMonth } from "@/lib/finance/vat/chain"
import { declarationRows } from "@/lib/finance/vat/rows"
import { SPECIAL_CASES, type VatMonthView, type VatPurchaseRow, type VatQuestion, type VatView } from "@/lib/finance/vat/types"

type Details = "offset" | "received" | "lines" | "checks"

/** «2 693,97» as the declaration is filled in; an English reader gets «2,693.97». */
export function qepik(value: number, locale: string): string {
  return new Intl.NumberFormat(locale === "en" ? "en-US" : "ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value / 100).replace(/\u202f/g, "\u00a0")
}

function useWords() {
  const t = useTranslations("finance.vat")
  const locale = useLocale()
  return {
    t,
    money: (value: number) => `${qepik(value, locale)} ₼`,
    bare: (value: number) => qepik(value, locale),
    day: (iso: string) => formatDate(iso, locale, { timeZone: "UTC" }),
    month: (month: string) => t(`months.${Number(month.slice(5))}`),
    refusal: (error: unknown) => {
      const code = error instanceof FinanceApiError ? error.code : undefined
      return code && t.has(`refused.${code}`) ? t(`refused.${code}`) : t("refused.other")
    },
  }
}

export function VatDashboard({ onOpenTab }: { onOpenTab: (tab: string) => void }) {
  const w = useWords()
  const [own, setOwn] = useState<string | null>(null)
  const [month, setMonth] = useState<string | null>(null)
  const { data, isLoading, isError } = useVat(own, month)

  if (isError) return <p className="p-8 text-center text-muted-foreground">{w.t("loadFailed")}</p>
  if (isLoading || !data) return <p className="p-8 text-center text-muted-foreground">{w.t("loading")}</p>
  if (data.companies.length === 0) {
    return (
      <Card><CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
        <div className="max-w-xl space-y-1">
          <h2 className="text-lg font-semibold">{w.t("blankTitle")}</h2>
          <p className="text-sm text-muted-foreground">{w.t("blankText")}</p>
        </div>
        <Button onClick={() => onOpenTab("e-qaime")}><FileSpreadsheet className="mr-1.5 h-4 w-4" />{w.t("blankButton")}</Button>
      </CardContent></Card>
    )
  }
  const company = (
    data.companies.length > 1 && (
      <div className="flex items-center gap-2">
        <Label htmlFor="vat-company">{w.t("company")}</Label>
        <Select id="vat-company" value={own ?? data.profile?.ownVoen ?? data.companies[0].voen} onChange={(event) => { setOwn(event.target.value); setMonth(null) }}>
          {data.companies.map((row) => <option key={row.voen} value={row.voen}>{row.name} · {row.voen}</option>)}
        </Select>
      </div>
    )
  )
  if (!data.profile || !data.month) return <div className="space-y-4">{company}<Setup data={data} own={own ?? data.companies[0].voen} /></div>
  return (
    <div className="space-y-4">
      {company}
      <Months data={data} onPick={setMonth} />
      <Month key={`${data.profile.ownVoen}:${data.month.month}`} view={data} month={data.month} onMonth={setMonth} />
    </div>
  )
}

// ─── The first time ──────────────────────────────────────────────────────────

function Setup({ data, own, onDone }: { data: VatView; own: string; onDone?: () => void }) {
  const w = useWords()
  const { canWrite } = useFinanceAccess()
  const action = useVatAction()
  const current = data.today.slice(0, 7)
  const [start, setStart] = useState(data.profile?.startMonth ?? nextMonth(current, -1))
  const [debt, setDebt] = useState(data.profile ? String(data.profile.openingDebt / 100) : "")
  const [tried, setTried] = useState(false)
  const value = typedNumber(debt) ?? Number.NaN
  const wrong = !Number.isFinite(value) || value < 0
  const choices = Array.from({ length: 13 }, (_, i) => nextMonth(current, -i))
  if (!choices.includes(start)) choices.push(start)
  const before = nextMonth(start, -1)

  const save = async () => {
    setTried(true)
    if (wrong) return document.getElementById("vat-debt")?.focus()
    try {
      await action.mutateAsync({ path: "profile", method: "PUT", body: { ownVoen: own, startMonth: start, openingDebt: Math.round(value * 100) } })
      onDone?.()
    } catch (error) { toast.error(w.refusal(error)) }
  }
  if (!canWrite) return <p className="p-6 text-sm text-muted-foreground">{w.t("setupReader")}</p>
  return (
    <Card data-testid="vat-setup"><CardContent className="max-w-2xl space-y-5 p-6">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{w.t("setupTitle")}</h2>
        <p className="text-sm text-muted-foreground">{w.t("setupText")}</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="vat-start">{w.t("setupStart")}</Label>
        <Select id="vat-start" value={start} onChange={(event) => setStart(event.target.value)}>
          {choices.map((m) => <option key={m} value={m}>{w.month(m)} {m.slice(0, 4)}</option>)}
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="vat-debt">{w.t("setupDebt")}</Label>
        <Input id="vat-debt" inputMode="decimal" value={debt} onChange={(event) => setDebt(event.target.value)} placeholder="0,00" aria-invalid={tried && wrong} />
        <p className="text-sm text-muted-foreground">{w.t("setupDebtHint", { month: w.month(before) })}</p>
        {tried && wrong && <FieldProblem text={w.t("setupDebtWrong")} />}
      </div>
      <Button onClick={save} disabled={action.isPending}>{w.t("setupSave")}</Button>
    </CardContent></Card>
  )
}

// ─── The months ──────────────────────────────────────────────────────────────

const TONE: Record<string, string> = {
  good: "text-emerald-700 dark:text-emerald-400", wait: "text-amber-700 dark:text-amber-400", bad: "text-red-700 dark:text-red-400", calm: "text-muted-foreground",
}
const MONTH_TONE = { sent: "good", ready: "good", questions: "wait", running: "calm", blocked: "bad", moved: "bad" } as const
const MONTH_ICON = { sent: Check, ready: Check, questions: CircleHelp, running: Clock, blocked: AlertTriangle, moved: AlertTriangle }

function Months({ data, onPick }: { data: VatView; onPick: (month: string) => void }) {
  const w = useWords()
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(150px,1fr))]" role="group" aria-label={w.t("monthsLabel")} data-testid="vat-months">
      {data.months.map((row) => {
        const Icon = MONTH_ICON[row.state]
        const chosen = row.month === data.month?.month
        return (
          <button key={row.month} type="button" aria-pressed={chosen} onClick={() => onPick(row.month)}
            className={`rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary/50 ${chosen ? "border-primary ring-1 ring-primary/30" : "border-border"}`}>
            <span className="block text-sm font-medium">{w.month(row.month)} <span className="text-muted-foreground">{row.month.slice(0, 4)}</span></span>
            <span className="block whitespace-nowrap text-lg font-semibold tabular-nums">{w.money(row.sum)}</span>
            <span className={`flex items-center gap-1 text-xs ${TONE[MONTH_TONE[row.state]]}`}><Icon className="h-3.5 w-3.5 shrink-0" />{w.t(`state.${row.state}`, { count: row.questions })}</span>
          </button>
        )
      })}
    </div>
  )
}

// ─── One month ───────────────────────────────────────────────────────────────

function Month({ view, month, onMonth }: { view: VatView; month: VatMonthView; onMonth: (month: string) => void }) {
  const w = useWords()
  const { canWrite } = useFinanceAccess()
  const action = useVatAction()
  const [details, setDetails] = useState<Details>("offset")
  const [sending, setSending] = useState(false)
  const [settings, setSettings] = useState(false)
  const own = view.profile!.ownVoen
  const act = async (what: VatAction, done?: string) => {
    try { await action.mutateAsync(what); if (done) toast.success(done); return true } catch (error) { toast.error(w.refusal(error)); return false }
  }
  const shared = { view, month, own, canWrite, act, busy: action.isPending }
  const open = (tab: Details) => { setDetails(tab); document.getElementById("vat-details")?.scrollIntoView?.({ behavior: "smooth", block: "start" }) }
  const TABS: [Details, number | null][] = [["offset", month.purchases.length], ["received", month.receipts.length], ["lines", null], ["checks", null]]
  const read = view.companies.find((row) => row.voen === own)?.readAt

  return (
    <>
      <Answer {...shared} onOpen={open} onSend={() => setSending(true)} />
      <Questions {...shared} onOpen={open} onSend={() => setSending(true)} onMonth={onMonth} />
      <Card id="vat-details"><CardContent className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border">
          <div className="flex flex-wrap gap-1" role="tablist">
            {TABS.map(([tab, count]) => (
              <button key={tab} type="button" role="tab" aria-selected={details === tab} onClick={() => setDetails(tab)}
                className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${details === tab ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
                {w.t(`tab.${tab}`)}{count ? <span className="ml-1.5 text-muted-foreground">{count}</span> : null}
              </button>
            ))}
          </div>
          <Button variant="outline" size="sm" className="mb-2" asChild>
            <a href={`/api/finance/vat/export?own=${own}&month=${month.month}`} download><Download className="mr-1.5 h-4 w-4" />{w.t("excel")}</a>
          </Button>
        </div>
        {details === "offset" && <Purchases {...shared} />}
        {details === "received" && <Receipts {...shared} />}
        {details === "lines" && <Lines month={month} />}
        {details === "checks" && <Checks month={month} />}
      </CardContent></Card>
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <span>{view.profile!.ownName} · VÖEN {own}{read ? ` · ${w.t("readAt", { day: w.day(read) })}` : ""}</span>
        {canWrite && !view.profile!.locked && <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => setSettings((on) => !on)}>{w.t("changeSetup")}</button>}
      </p>
      {settings && <Setup data={view} own={own} onDone={() => setSettings(false)} />}
      {sending && <SendDialog {...shared} onClose={() => setSending(false)} />}
    </>
  )
}

interface Shared {
  view: VatView; month: VatMonthView; own: string; canWrite: boolean; busy: boolean
  act: (what: VatAction, done?: string) => Promise<boolean>
}

function Answer({ month, view, canWrite, own, act, busy, onOpen }: Shared & { onOpen: (tab: Details) => void; onSend: () => void }) {
  const w = useWords()
  const { lines, state } = month
  const refund = lines["327"].vat > 0
  const sum = refund ? lines["327"].vat : lines["326"].vat
  const arisen = lines["301"].vat
  const back = lines["324"].vat
  const less = lines["319.1"].vat
  const whole = Math.max(1, arisen + back)
  const share = (part: number) => `${Math.min(100, (part / whole) * 100).toFixed(2)}%`
  const daysLeft = Math.round((Date.parse(month.due) - Date.parse(view.today)) / 86_400_000)
  const title = refund ? "refund" : state === "sent" || state === "moved" ? "sent" : state === "running" ? "running" : "pay"
  const returned = month.purchases.filter((row) => row.restored > 0)

  return (
    <Card data-testid="vat-answer"><CardContent className="space-y-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-medium text-muted-foreground">{w.t(`answer.${title}`, { month: w.month(month.month) })}</h2>
          <p className="text-4xl font-semibold tabular-nums tracking-tight sm:text-5xl" data-testid="vat-sum">{w.money(sum)}</p>
          {month.declared ? (
            <p className={`mt-1 flex items-center gap-1.5 text-sm ${TONE.good}`}><Check className="h-4 w-4" />
              {w.t("sentOn", { day: w.day(month.declared.sentAt) })}{month.declared.registrationNo ? ` · № ${month.declared.registrationNo}` : ""}
            </p>
          ) : (
            <p className={`mt-1 flex items-center gap-1.5 text-sm ${daysLeft < 0 ? TONE.bad : "text-muted-foreground"}`}><Clock className="h-4 w-4" />
              {w.t(state === "running" ? "dueRunning" : daysLeft < 0 ? "dueLate" : "due", { day: w.day(month.due), count: Math.abs(daysLeft) })}
            </p>
          )}
        </div>
        {month.declared && canWrite && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => act({ path: "sent", method: "PUT", body: { ownVoen: own, month: month.month } }, w.t("takenBack"))}>
            <RotateCcw className="mr-1.5 h-4 w-4" />{w.t("takeBack")}
          </Button>
        )}
      </div>
      <ol className="grid gap-2 sm:grid-cols-3" data-testid="vat-steps">
        {([["answer", month.questions.length > 0 || month.blockers.length > 0 ? "now" : "done"], ["check", month.declared ? "done" : month.ready ? "now" : "later"], ["send", month.declared ? "done" : "later"]] as const).map(([step, at], index) => (
          <li key={step} className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 text-sm font-medium ${at === "now" ? "border-primary/60 bg-primary/5 text-foreground" : at === "done" ? "border-border text-emerald-700 dark:text-emerald-400" : "border-border text-muted-foreground"}`}>
            <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs ${at === "now" ? "bg-primary text-primary-foreground" : at === "done" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" : "bg-muted"}`}>{at === "done" ? <Check className="h-3.5 w-3.5" /> : index + 1}</span>
            {step === "answer" ? (at === "done" ? w.t("step.answered") : w.t("step.answer", { count: month.questions.length })) : step === "send" && at === "done" ? w.t("step.sent") : w.t(`step.${step}`)}
          </li>
        ))}
      </ol>
      <div className="flex h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label={w.t("barLabel")}>
        <span className="bg-emerald-600" style={{ width: share(lines["308"].vat + less) }} />
        <span className="bg-primary" style={{ width: refund ? "0%" : share(sum) }} />
      </div>
      <dl className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(180px,1fr))]">
        <Term sign="" label={w.t("term.arisen")} value={w.money(arisen)} link={w.t("term.arisenLink", { count: month.receipts.length })} onClick={() => onOpen("received")} />
        <Term sign="−" label={w.t("term.offset")} value={w.money(lines["308"].vat)} tone="text-emerald-700 dark:text-emerald-400" link={w.t("term.offsetLink")} onClick={() => onOpen("offset")} />
        {less > 0 && <Term sign="−" label={w.t("term.less")} value={w.money(less)} />}
        {back > 0 && <Term sign="+" label={w.t("term.back")} value={w.money(back)} />}
        <Term sign="=" label={w.t(refund ? "term.refund" : "term.pay")} value={w.money(sum)} tone="text-primary" />
      </dl>
      {returned.map((row) => <p key={row.id} className="rounded-lg bg-muted/60 px-3 py-2 text-sm">{w.t("backWhy", { name: row.name, serial: row.serial, sum: w.money(row.restored) })}</p>)}
    </CardContent></Card>
  )
}

function Term({ sign, label, value, tone = "", link, onClick }: { sign: string; label: string; value: string; tone?: string; link?: string; onClick?: () => void }) {
  return (
    <div className="flex gap-2">
      <span aria-hidden className="w-4 shrink-0 pt-4 text-xl text-muted-foreground">{sign}</span>
      <div>
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd><span className={`block whitespace-nowrap text-xl font-semibold tabular-nums ${tone}`}>{value}</span>
          {link && <button type="button" onClick={onClick} className="text-xs underline underline-offset-2 hover:text-foreground">{link}</button>}
        </dd>
      </div>
    </div>
  )
}

// ─── What waits for a person ─────────────────────────────────────────────────

/** A question in a line: the panel of «Finance» lists them with the same words. */
export function useVatQuestionTitle(): (question: VatQuestion, month: string) => string {
  const w = useWords()
  return (question, month) =>
    question.kind === "payment" ? w.t("q.paymentTitle", { sum: w.money(question.vat) })
      : question.kind === "awaiting" ? w.t("q.awaitingTitle", { name: question.name })
        : question.kind === "receipt" ? w.t("q.receiptTitle", { sum: w.money(question.amount), name: question.name || w.t("unknownPayer") })
          : w.t("q.specialTitle", { month: w.month(month) })
}

const isSure = (question: VatQuestion) => question.kind === "payment" && !!question.likely?.sure
const keyOf = (question: VatQuestion) => `${question.kind}:${question.id}`
type Tie = Extract<VatAction, { path: "payments"; method: "POST" }>["body"]
const tieOf = (own: string, question: Extract<VatQuestion, { kind: "payment" }>, invoiceId: string): Tie =>
  question.id.startsWith("bank:") ? { ownVoen: own, invoiceId, bankLineId: question.id.slice(5) } : { ownVoen: own, invoiceId, paymentId: question.id }

/**
 * One question at a time (owner 2026-12-21: «что будет, когда список длинный?»). Twelve questions are one card with
 * «3 of 12», not twelve cards; the payments that name their own invoice are tied at one press; the list is there for
 * whoever wants it, folded.
 */
function Questions({ month, own, canWrite, act, busy, onOpen, onSend, onMonth }: Shared & { onOpen: (tab: Details) => void; onSend: () => void; onMonth: (month: string) => void }) {
  const w = useWords()
  const title = useVatQuestionTitle()
  const tieMany = useVatTieMany()
  const [skipped, setSkipped] = useState<string[]>([])
  const [picked, setPicked] = useState<string | null>(null)
  const [listed, setListed] = useState(false)
  const [sureOpen, setSureOpen] = useState(false)
  // The most questions this month has had while the screen is open: «3 of 12» counts from it.
  const [most, setMost] = useState(month.questions.length)
  if (month.questions.length > most) setMost(month.questions.length)

  const special = month.answers.find((a) => a.refType === "month")
  const named = special && special.answer !== "none" ? special.answer.split(",") : []
  const later = month.answers.filter((a) => a.answer === "later")
  const nothing = month.questions.length === 0 && month.blockers.length === 0
  if (month.state === "sent") return null

  const sure = month.questions.filter(isSure) as Extract<VatQuestion, { kind: "payment" }>[]
  // One sure payment is an ordinary question; several are settled together.
  const together = canWrite && sure.length > 1 ? sure : []
  const one = month.questions.filter((question) => !together.includes(question as never))
  const current = one.find((question) => keyOf(question) === picked) ?? one.find((question) => !skipped.includes(keyOf(question))) ?? one[0] ?? null
  const done = most - month.questions.length
  const skip = () => {
    if (!current) return
    setPicked(null)
    setSkipped((list) => (one.every((question) => [...list, keyOf(current)].includes(keyOf(question))) ? [] : [...list, keyOf(current)]))
    toast.message(w.t("one.skipped"))
  }
  const tieAll = async () => {
    const result = await tieMany.mutateAsync(together.map((question) => tieOf(own, question, question.likely!.id)))
    if (result.failed) toast.error(w.t("sure.part", result))
    else toast.success(w.t("sure.done", { count: result.done }))
  }
  const answered = !!special || later.length > 0 || month.said.length > 0

  return (
    <div className="space-y-4" data-testid="vat-questions">
      {together.length > 0 && (
        <Card className="border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/30" data-testid="vat-sure"><CardContent className="space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <div className="min-w-0 flex-1 basis-72"><h2 className="font-semibold">{w.t("sure.title", { count: together.length })}</h2><p className="text-sm text-muted-foreground">{w.t("sure.text")}</p></div>
            <Button variant="ghost" size="sm" aria-expanded={sureOpen} onClick={() => setSureOpen((on) => !on)}>{w.t(sureOpen ? "sure.close" : "sure.open")}</Button>
            <Button disabled={busy || tieMany.isPending} onClick={tieAll}>{w.t("sure.go", { count: together.length })}</Button>
          </div>
          {sureOpen && (
            <ul className="divide-y divide-emerald-200/70 text-sm dark:divide-emerald-900">
              {together.map((question) => (
                <li key={question.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-1.5">
                  <span className="min-w-0"><b className="font-medium">{question.likely!.name}</b> <span className="text-muted-foreground">{question.likely!.serial} · {w.day(question.day)}</span></span>
                  <b className="whitespace-nowrap tabular-nums">{w.money(question.vat)}</b>
                </li>
              ))}
            </ul>
          )}
        </CardContent></Card>
      )}

      {current && (
        <Card data-testid="vat-one"><CardContent className="space-y-4 p-5 sm:p-6">
          <div className="flex items-center gap-3 text-xs font-medium text-muted-foreground">
            <b data-testid="vat-progress">{w.t("one.progress", { done: done + 1, total: most })}</b>
            <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-emerald-600 transition-[width]" style={{ width: `${(done / most) * 100}%` }} /></span>
          </div>
          <Question key={keyOf(current)} {...{ question: current, month, own, canWrite, act, busy }} />
          {canWrite && one.length > 1 && <button type="button" className="text-sm font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={skip}>{w.t("one.skip")}</button>}
        </CardContent></Card>
      )}

      {month.blockers.map((issue, index) => (
        <div key={index} className="flex gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm dark:border-red-900 dark:bg-red-950/30" data-testid="vat-blocker">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700 dark:text-red-400" />
          <p>{issue.code === "unsupported" ? w.t(`blocker.${issue.what}`)
            : w.t(`blocker.${issue.code}`, { serial: issue.serial ?? "—", sum: w.money("vat" in issue ? issue.vat : "difference" in issue ? Math.abs(issue.difference) : 0) })}</p>
        </div>
      ))}

      {(month.questions.length > 1 || answered) && (
        <Card data-testid="vat-list"><CardContent className="space-y-2 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">{w.t("one.listTitle", { count: month.questions.length })}</h2>
            <Button variant="ghost" size="sm" aria-expanded={listed} onClick={() => setListed((on) => !on)}>{w.t(listed ? "one.listClose" : "one.listOpen")}</Button>
          </div>
          {listed && (
            <>
              <ul className="divide-y divide-border/60 text-sm">
                {month.questions.map((question) => (
                  <li key={keyOf(question)} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                    <span className="min-w-0 flex-1 basis-64">{title(question, month.month)}{"name" in question && question.kind === "payment" && question.name ? <span className="text-muted-foreground"> · {question.name}</span> : null}</span>
                    {!together.includes(question as never) && keyOf(question) !== (current && keyOf(current)) && <Button size="sm" variant="outline" onClick={() => { setPicked(keyOf(question)); document.querySelector('[data-testid="vat-one"]')?.scrollIntoView?.({ behavior: "smooth", block: "center" }) }}>{w.t("one.pick")}</Button>}
                  </li>
                ))}
              </ul>
              {canWrite && answered && <h3 className="pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{w.t("one.answeredTitle")}</h3>}
              {canWrite && special && (
                <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><Check className="h-4 w-4 text-emerald-600" />
                  {named.length ? w.t("specialNamed", { list: named.map((key) => w.t(`special.${key}`)).join(", ") }) : w.t("specialNone")}
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => act({ path: "answers", method: "PUT", body: { ownVoen: own, on: "special", month: month.month, answer: null } })}>{w.t("undo")}</Button>
                </p>
              )}
              {canWrite && later.map((answer) => (
                <p key={answer.refId} className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><Check className="h-4 w-4 text-emerald-600" />
                  {w.t("laterSaid", { serial: month.purchases.find((row) => row.id === answer.refId)?.serial ?? w.t("laterPayment") })}
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => act({ path: "answers", method: "PUT", body: { ownVoen: own, on: "later", id: answer.refId, month: month.month, answer: null } })}>{w.t("undo")}</Button>
                </p>
              ))}
              {canWrite && month.said.map((row) => (
                <p key={row.id} className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><Check className="h-4 w-4 text-emerald-600" />
                  {w.t(`said.${row.answer}`, { name: row.name || w.t("unknownPayer"), sum: w.money(row.amount), day: w.day(row.day) })}
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => act({ path: "answers", method: "PUT", body: row.answer === "not_sale" ? { ownVoen: own, on: "receipt", id: row.id, answer: null } : row.answer === "not_vat" ? { ownVoen: own, on: "bank_payment", id: row.id, answer: null } : { ownVoen: own, on: "invoice", id: row.id, answer: null } })}>{w.t("undo")}</Button>
                </p>
              ))}
            </>
          )}
        </CardContent></Card>
      )}

      {nothing && (
        <Card><CardContent className="p-5 sm:p-6">
          {month.state === "running" ? <p className="text-sm text-muted-foreground">{w.t("runningText")}</p>
            : month.earlierOpen ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm">{w.t("earlierFirst", { month: w.month(month.earlierOpen) })}</p>
                <Button variant="outline" size="sm" onClick={() => onMonth(month.earlierOpen!)}>{w.t("openMonth", { month: w.month(month.earlierOpen) })}</Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-4" data-testid="vat-ready">
                <div className="max-w-2xl"><h2 className="text-lg font-semibold">{w.t(month.state === "moved" ? "movedTitle" : "readyTitle")}</h2>
                  <p className="text-sm text-muted-foreground">{month.state === "moved"
                    ? w.t("movedText", { was: w.money(month.declared!.lines["326"].vat), now: w.money(month.lines["326"].vat) }) : w.t("readyText")}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => onOpen("lines")}><Copy className="mr-1.5 h-4 w-4" />{w.t("openLines")}</Button>
                  {canWrite && <Button onClick={onSend}><Check className="mr-1.5 h-4 w-4" />{w.t(month.state === "moved" ? "sentCorrection" : "sentButton")}</Button>}
                </div>
              </div>
            )}
        </CardContent></Card>
      )}
    </div>
  )
}

function Question({ question, month, own, canWrite, act, busy }: Pick<Shared, "month" | "own" | "canWrite" | "act" | "busy"> & { question: VatQuestion }) {
  const w = useWords()
  const [choosing, setChoosing] = useState(false)
  const [invoiceId, setInvoiceId] = useState("")
  const [cases, setCases] = useState<string[]>([])
  const open = month.purchases.filter((row) => row.state !== "void" && row.left > 0)
  const answer = (body: Extract<VatAction, { path: "answers" }>["body"]) => act({ path: "answers", method: "PUT", body })
  const title = useVatQuestionTitle()
  const tie = (id: string) => question.kind === "payment" ? act({ path: "payments", method: "POST", body: tieOf(own, question, id) }) : Promise.resolve(false)
  const text = question.kind === "payment"
    ? w.t(question.likely ? "q.paymentLikely" : "q.paymentText", { day: w.day(question.day), name: question.name ?? question.label ?? "", serial: question.likely?.serial ?? "", seller: question.likely?.name ?? "" })
    : question.kind === "awaiting" ? w.t("q.awaitingText", { sum: w.money(question.vat), serial: question.serial })
      : question.kind === "receipt" ? w.t(question.source === "bank" ? "q.receiptBank" : "q.receiptInvoice", { day: w.day(question.day), label: question.label || "—" })
        : w.t("q.specialText")

  return (
    <div className="space-y-4" data-testid={`vat-question-${question.kind}`}>
      <div className="space-y-4">
        <div className="max-w-2xl space-y-1.5"><h2 className="text-balance text-xl font-semibold leading-snug sm:text-2xl">{title(question, month.month)}</h2><p className="text-sm text-muted-foreground">{text}</p></div>
        {canWrite && (
          <div className="flex flex-wrap gap-2 [&>button]:max-sm:w-full">
            {question.kind === "payment" && <>
              {question.likely && <Button disabled={busy} onClick={() => tie(question.likely!.id)}>{w.t("q.tieLikely")}</Button>}
              {open.length > 0 && <Button variant="outline" onClick={() => setChoosing((on) => !on)}>{w.t("q.chooseInvoice")}</Button>}
              <Button variant="outline" disabled={busy} onClick={() => answer({ ownVoen: own, on: "later", id: question.id, month: month.month, answer: "later" })}>{w.t("q.later")}</Button>
              {question.id.startsWith("bank:") && <Button variant="ghost" disabled={busy} onClick={() => answer({ ownVoen: own, on: "bank_payment", id: question.id, answer: "not_vat" })}>{w.t("q.notVat")}</Button>}
            </>}
            {question.kind === "awaiting" && <>
              <Button disabled={busy} onClick={() => answer({ ownVoen: own, on: "invoice", id: question.id, answer: "accepted" })}>{w.t("q.accepted")}</Button>
              <Button variant="outline" disabled={busy} onClick={() => answer({ ownVoen: own, on: "later", id: question.id, month: month.month, answer: "later" })}>{w.t("q.later")}</Button>
            </>}
            {question.kind === "receipt" && (question.mode === "net" ? ["sale_net", "sale_gross", "not_sale"] as const : ["sale_gross", "sale_net", "not_sale"] as const).map((said, index) => (
              <Button key={said} variant={index === 0 ? "default" : "outline"} disabled={busy} onClick={() => answer({ ownVoen: own, on: "receipt", id: question.id, answer: said })}>{w.t(`q.${said}`)}</Button>
            ))}
          </div>
        )}
      </div>
      {question.kind === "payment" && choosing && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 space-y-1"><Label htmlFor={`tie-${question.id}`}>{w.t("q.whichInvoice")}</Label>
            <Select id={`tie-${question.id}`} value={invoiceId} onChange={(event) => setInvoiceId(event.target.value)}>
              <option value="">{w.t("q.pick")}</option>
              {open.map((row) => <option key={row.id} value={row.id}>{row.serial} · {row.name} · {w.money(row.left)}</option>)}
            </Select>
          </div>
          <Button size="sm" disabled={!invoiceId || busy} onClick={() => tie(invoiceId)}>{w.t("q.tie")}</Button>
        </div>
      )}
      {question.kind === "special" && canWrite && (
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            {SPECIAL_CASES.map((key) => (
              <label key={key} className="flex items-start gap-2 text-sm">
                <Checkbox checked={cases.includes(key)} onCheckedChange={(on) => setCases((list) => (on ? [...list, key] : list.filter((one) => one !== key)))} />
                <span>{w.t(`special.${key}`)}</span>
              </label>
            ))}
          </div>
          <Button size="sm" disabled={busy} onClick={() => answer({ ownVoen: own, on: "special", month: month.month, answer: SPECIAL_CASES.filter((key) => cases.includes(key)) })}>
            {cases.length ? w.t("q.specialSome") : w.t("q.specialNone")}
          </Button>
        </div>
      )}
    </div>
  )
}

// ─── Details ─────────────────────────────────────────────────────────────────

const CHIP: Record<VatPurchaseRow["state"], string> = {
  full: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300", part: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  unpaid: "bg-muted text-foreground/70", awaiting: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300", void: "bg-muted text-muted-foreground",
}
const HEAD = "px-3 py-2 text-xs font-medium text-muted-foreground"
const CELL = "px-3 py-2.5 tabular-nums max-md:flex max-md:justify-between max-md:gap-3 max-md:px-0 max-md:py-1 max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]"

function Table({ head, children, foot }: { head: [string, "l" | "r"][]; children: ReactNode; foot?: ReactNode }) {
  return (
    <table className="w-full text-sm max-md:block">
      <thead className="max-md:hidden"><tr className="border-b border-border">{head.map(([label, side], i) => <th key={i} scope="col" className={`${HEAD} ${side === "l" ? "text-left" : "text-right"}`}>{label}</th>)}</tr></thead>
      <tbody className="max-md:block">{children}</tbody>
      {foot && <tfoot className="max-md:block">{foot}</tfoot>}
    </table>
  )
}
const ROW = "border-b border-border align-top max-md:block max-md:py-3"

/** Some of the invoice's VAT is not recorded as paid. */
const owes = (row: VatPurchaseRow) => row.state !== "void" && row.left > 0 && row.payments.reduce((total, payment) => total + payment.vat, 0) < row.vat

function Purchases({ month, own, canWrite, act, busy, view }: Shared) {
  const w = useWords()
  const [filter, setFilter] = useState<"all" | "now" | "left">("all")
  const [opened, setOpened] = useState<string | null>(null)
  const keep = { all: () => true, now: (row: VatPurchaseRow) => row.offset > 0, left: (row: VatPurchaseRow) => row.left > 0 }
  const rows = useMemo(() => {
    const rank = { awaiting: 0, void: 1, part: 2, unpaid: 3, full: 4 }
    return [...month.purchases].sort((a, b) => rank[a.state] - rank[b.state] || a.day.localeCompare(b.day))
  }, [month.purchases])
  const shown = rows.filter(keep[filter])
  const unpaid = rows.filter((row) => row.state === "unpaid" || row.state === "part").reduce((total, row) => total + row.left, 0)
  if (rows.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">{w.t("noPurchases")}</p>
  const head = ["invoice", "seller", "vat", "before", "now", "left", "stateHead"].map((key, i): [string, "l" | "r"] => [w.t(`col.${key}`), i < 2 || i === 6 ? "l" : "r"])
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {(["all", "now", "left"] as const).map((key) => (
          <button key={key} type="button" data-crm-filter data-state={filter === key ? "active" : "inactive"} aria-pressed={filter === key} onClick={() => setFilter(key)} className="h-9 px-3 text-sm">{w.t(`filter.${key}`)} · {rows.filter(keep[key]).length}</button>
        ))}
      </div>
      <Table head={[...head, ["", "r"]]}>
        {shown.map((row) => [
          <tr key={row.id} className={ROW} data-testid="vat-purchase">
            <td className="px-3 py-2.5 max-md:block max-md:px-0 max-md:py-0"><b className="font-medium">{row.serial}</b><span className="block text-xs text-muted-foreground">{w.day(row.day)}</span></td>
            <td className="px-3 py-2.5 max-md:block max-md:px-0 max-md:py-1">{row.name}</td>
            <td className={`${CELL} text-right`} data-label={w.t("col.vat")}>{w.bare(row.vat)}</td>
            <td className={`${CELL} text-right text-muted-foreground`} data-label={w.t("col.before")}>{row.before ? w.bare(row.before) : "—"}</td>
            <td className={`${CELL} text-right font-medium ${row.offset ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}`} data-label={w.t("col.now")}>{row.offset ? w.bare(row.offset) : row.restored ? `−${w.bare(row.restored)}` : "—"}</td>
            <td className={`${CELL} text-right`} data-label={w.t("col.left")}>{row.left ? w.bare(row.left) : "—"}</td>
            <td className="px-3 py-2.5 max-md:block max-md:px-0"><span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs ${CHIP[row.state]}`}>{w.t(row.later ? "purchase.later" : `purchase.${row.state}`)}</span></td>
            <td className="px-3 py-2 text-right max-md:block max-md:px-0 max-md:text-left">
              {(canWrite && owes(row) || row.payments.length > 0) && (
                <Button size="sm" variant="outline" aria-expanded={opened === row.id} onClick={() => setOpened(opened === row.id ? null : row.id)}>{w.t(owes(row) && canWrite ? "payButton" : "paidButton")}</Button>
              )}
            </td>
          </tr>,
          opened === row.id && (
            <tr key={`${row.id}:open`} className={ROW}><td colSpan={8} className="bg-muted/40 px-3 py-3 max-md:block">
              <Payments row={row} month={month} today={view.today} own={own} canWrite={canWrite} act={act} busy={busy} onDone={() => setOpened(null)} />
            </td></tr>
          ),
        ])}
      </Table>
      {unpaid > 0 && <p className="text-sm text-muted-foreground">{w.t("unpaidNote", { sum: w.money(unpaid) })}</p>}
    </div>
  )
}

function Payments({ row, month, today, own, canWrite, act, busy, onDone }: Pick<Shared, "own" | "canWrite" | "act" | "busy" | "month"> & { row: VatPurchaseRow; today: string; onDone: () => void }) {
  const w = useWords()
  const paid = row.payments.reduce((total, payment) => total + payment.vat, 0)
  const rest = Math.max(0, row.vat - paid)
  const end = lastDay(month.month)
  const [day, setDay] = useState(end < today ? end : today)
  const [sum, setSum] = useState((rest / 100).toFixed(2).replace(".", ","))
  const value = Math.round((typedNumber(sum) ?? Number.NaN) * 100)
  const wrong = !Number.isFinite(value) || value <= 0 || value > rest
  return (
    <div className="space-y-3">
      {row.payments.map((payment) => (
        <p key={payment.id} className="flex flex-wrap items-center gap-2 text-sm">{w.t("paidOn", { day: w.day(payment.day), sum: w.money(payment.vat) })}
          {canWrite && <Button variant="ghost" size="sm" disabled={busy} onClick={() => act({ path: `payments/${payment.id}`, method: "PUT" })}><Trash2 className="mr-1 h-3.5 w-3.5" />{w.t("removePayment")}</Button>}
        </p>
      ))}
      {canWrite && rest > 0 && (
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1"><Label htmlFor={`sum-${row.id}`}>{w.t("paySum")}</Label><Input id={`sum-${row.id}`} inputMode="decimal" className="w-36" value={sum} onChange={(event) => setSum(event.target.value)} aria-invalid={wrong} /></div>
          <div className="space-y-1"><Label htmlFor={`day-${row.id}`}>{w.t("payDay")}</Label><Input id={`day-${row.id}`} type="date" className="w-44" max={today} value={day} onChange={(event) => setDay(event.target.value)} /></div>
          <Button size="sm" disabled={busy || wrong || !day || day > today} onClick={async () => { if (await act({ path: "payments", method: "POST", body: { ownVoen: own, invoiceId: row.id, day, vat: value } }, w.t("paidSaved"))) onDone() }}>{w.t("paySave")}</Button>
          {wrong && <FieldProblem text={w.t("payWrong", { sum: w.money(rest) })} />}
        </div>
      )}
      <p className="text-xs text-muted-foreground">{w.t("payHint")}</p>
    </div>
  )
}

function Receipts({ month, own, canWrite, act, busy }: Shared) {
  const w = useWords()
  if (month.receipts.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">{w.t("noReceipts")}</p>
  const sales = month.receipts.filter((row) => row.net !== null && !row.foreign)
  const head = ["customer", "what", "day", "came", "net"].map((key, i): [string, "l" | "r"] => [w.t(`col.${key}`), i < 3 ? "l" : "r"])
  return (
    <div className="space-y-3">
      <Table head={[...head, ["", "r"]]} foot={
        <tr className="font-semibold max-md:block max-md:py-3"><td colSpan={4} className="px-3 py-3 max-md:hidden">{w.t("total")}</td><td className={`${CELL} text-right`} data-label={w.t("total")}>{w.bare(sales.reduce((total, row) => total + row.net!, 0))}</td><td className="max-md:hidden" /></tr>
      }>
        {month.receipts.map((row) => (
          <tr key={row.id} className={ROW} data-testid="vat-receipt">
            <td className="px-3 py-2.5 font-medium max-md:block max-md:px-0 max-md:py-0">{row.name || w.t("unknownPayer")}</td>
            <td className="px-3 py-2.5 max-md:block max-md:px-0 max-md:py-1">{row.net === null ? w.t("receipt.asked") : row.advance === row.net ? w.t("receipt.advance") : row.advance > 0 ? w.t("receipt.both", { sum: w.money(row.advance) }) : w.t("receipt.debt")}
              {row.label && <span className="block max-w-xs truncate text-xs text-muted-foreground">{row.label}</span>}</td>
            <td className={CELL} data-label={w.t("col.day")}>{w.day(row.day)}</td>
            <td className={`${CELL} text-right`} data-label={w.t("col.came")}>{w.bare(row.amount)}</td>
            <td className={`${CELL} text-right font-medium`} data-label={w.t("col.net")}>{row.net === null ? "—" : w.bare(row.net)}</td>
            <td className="px-3 py-2 text-right max-md:block max-md:px-0 max-md:text-left">
              {canWrite && row.net !== null && month.state !== "sent" && (
                <Button size="sm" variant="ghost" disabled={busy} title={w.t(`mode.${row.mode}`)} onClick={() => act({ path: "answers", method: "PUT", body: { ownVoen: own, on: "receipt", id: row.id, answer: row.mode === "net" ? "sale_gross" : "sale_net" } })}>{w.t(row.mode === "net" ? "mode.toGross" : "mode.toNet")}</Button>
              )}
            </td>
          </tr>
        ))}
      </Table>
      <p className="text-sm text-muted-foreground">{w.t("receiptsNote")}</p>
    </div>
  )
}

function Lines({ month }: { month: VatMonthView }) {
  const w = useWords()
  const copy = async (value: number) => {
    try { await navigator.clipboard.writeText((value / 100).toFixed(2)); toast.success(w.t("copied", { sum: w.bare(value) })) } catch { toast.error(w.t("refused.other")) }
  }
  return (
    <div className="space-y-4" data-testid="vat-lines">
      <p className="text-sm text-muted-foreground">{w.t("linesNote")}</p>
      {!month.ready && <p className={`flex items-center gap-1.5 text-sm ${TONE.wait}`}><AlertTriangle className="h-4 w-4 shrink-0" />{w.t("linesNotReady")}</p>}
      {declarationRows(month.lines).map(([group, rows]) => (
        <section key={group}>
          <h3 className="border-b border-border pb-1 text-sm font-semibold">{w.t(`group.${group}`)}</h3>
          {rows.map(([line, key, value]) => (
            <div key={key} className="grid grid-cols-[5.5rem_1fr_auto_auto] items-center gap-3 border-b border-border/60 py-1.5 text-sm max-sm:grid-cols-[1fr_auto]">
              <span className="font-medium tabular-nums max-sm:col-span-2">{line}</span>
              <span className="max-sm:col-span-2">{w.t(`line.${key}`)}</span>
              <span className="whitespace-nowrap text-right font-semibold tabular-nums max-sm:text-left">{w.bare(value)}</span>
              <Button size="sm" variant="ghost" onClick={() => copy(value)}><Copy className="mr-1 h-3.5 w-3.5" />{w.t("copy")}</Button>
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}

function Checks({ month }: { month: VatMonthView }) {
  const w = useWords()
  const has = (kind: VatQuestion["kind"]) => month.questions.some((question) => question.kind === kind)
  const blocked = (...codes: string[]) => month.blockers.some((issue) => codes.includes(issue.code))
  const rows: [string, boolean][] = [
    ["debt", !blocked("debt_differs_from_declared", "debt_negative")], ["money", !has("receipt")], ["payments", !has("payment") && !blocked("paid_over_invoice")],
    ["approved", !has("awaiting")], ["special", !has("special") && !blocked("unsupported", "return_unpaid")],
  ]
  return (
    <ul className="divide-y divide-border">
      {rows.map(([key, fine]) => (
        <li key={key} className="flex gap-3 py-3 text-sm">{fine ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
          <div><p className="font-medium">{w.t(`check.${key}.${fine ? "good" : "bad"}`)}</p><p className="text-muted-foreground">{w.t(`check.${key}.text`)}</p></div>
        </li>
      ))}
    </ul>
  )
}

function SendDialog({ month, own, act, busy, onClose }: Shared & { onClose: () => void }) {
  const w = useWords()
  const [number, setNumber] = useState("")
  const save = async () => {
    if (await act({ path: "sent", method: "POST", body: { ownVoen: own, month: month.month, ...(number.trim() ? { registrationNo: number.trim() } : {}) } }, w.t("sentSaved", { month: w.month(month.month) }))) onClose()
  }
  return (
    <Dialog open onOpenChange={(on) => { if (!on) onClose() }}>
      <DialogHeader><DialogTitle>{w.t("sendTitle", { month: w.month(month.month) })}</DialogTitle></DialogHeader>
      <DialogContent className="space-y-4">
        <p className="text-sm">{w.t("sendText")}</p>
        <div className="space-y-1.5"><Label htmlFor="vat-reg">{w.t("sendNumber")}</Label><Input id="vat-reg" value={number} maxLength={40} onChange={(event) => setNumber(event.target.value)} /></div>
      </DialogContent>
      <DialogFooter><Button variant="outline" onClick={onClose}>{w.t("cancel")}</Button><Button disabled={busy} onClick={save}>{w.t("sendSave")}</Button></DialogFooter>
    </Dialog>
  )
}
