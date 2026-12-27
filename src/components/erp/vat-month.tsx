"use client"

/**
 * «НДС за месяц» (ERP card 039; rules I-01, I-06, P-03–P-12; the owner's pictures docs/mockups/erp-vat-month): how much VAT is owed for a month, in one
 * line; which of the suppliers' VAT is taken off it, gathered by the program; what will not be taken and why. «Таблица» is
 * «Взаимозачет НДС» of the program with its columns.
 */
import { useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, Loader2, NotebookText, Plus, Trash2, Undo2 } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { DEBTS_PAGE } from "@/components/erp/debt-report"
import { entriesAddress } from "@/components/erp/document-entries"
import { ledgerAddress } from "@/components/erp/ledger-state"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { isSum } from "@/components/erp/payment-state"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { useMayPay, useMayWriteOff } from "@/components/erp/use-may-write"
import { WRITEOFF_PAGE, writeoffOf } from "@/components/erp/vat-writeoff-state"
import { InvoicePick, shortNumber, useInvoiceName, useMonthWords } from "@/components/erp/vat-month-parts"
import { useVatMonth, useVatWork, type DraftRow, type VatAnswer, type VatWork } from "@/components/erp/vat-month-state"
import { VatMonthSheet } from "@/components/erp/vat-month-sheet"
import { Badge, Block, BLOCK, LookSwitch, Picture, Tag, Tile, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { DOCUMENT_PAGES, paymentsOf } from "@/lib/erp/documents"
import { NO_SETTINGS, type AccountReport } from "@/lib/erp/ledger-reports"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { monthBy, monthEquation, offsetTotal, type MonthState } from "@/lib/erp/vat-offset"
import type { VatMonth, WaitingVat } from "@/lib/erp/vat-month-store"
import type { OffsetRow } from "@/lib/erp/vat-offset-store"
import { cn } from "@/lib/utils"

const units = (sum: string) => toUnits(sum, SCALE.money)
const isZero = (sum: string) => units(sum) === 0n
const Wait = () => <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
const Failed = ({ text }: { text: string }) => (text ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="vat-failed">{text}</p> : null)
const Back = ({ children }: { children: ReactNode }) => <Link href="/accounting" className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)}><ArrowLeft className="size-4" aria-hidden /> {children}</Link>

export function VatMonthPage({ document }: { /** One of the documents: its month is opened. */ document?: string }) {
  const t = useTranslations("erpWork.vatMonth")
  const [look, setLook] = useLook()
  const page = useVatMonth(document)
  const { answer, failed } = page
  if (!answer || !look) return <div className="flex-1 space-y-4 p-4 md:p-6"><Back>{t("back")}</Back>{failed ? <Failed text={failed} /> : <Wait />}</div>
  if (!answer.month) return <div className="flex-1 space-y-4 p-4 md:p-6"><Back>{t("back")}</Back><Block><p className="text-muted-foreground" data-testid="vat-no-organization">{t("noOrganization")}</p></Block></div>
  // Read anew, the month begins again: the table is the document's, or what the program gathered now.
  return <Opened key={page.turn} answer={answer} month={answer.month} look={look} setLook={setLook} failed={failed} read={page.read} choose={page.choose} />
}

function Opened({ answer, month, look, setLook, failed, read, choose }: {
  answer: VatAnswer; month: VatMonth; look: "simple" | "sheet"; setLook: (look: "simple" | "sheet") => void; failed: string; read: () => Promise<void>; choose: (next: { month?: string; organization?: string }) => void
}) {
  const t = useTranslations("erpWork.vatMonth")
  const guide = useScreenGuide("vatMonth")
  const monthWord = useMonthWords(answer.now)
  const work = useVatWork({ answer, month, onSaved: read })
  const guard = useLeaveGuard(work.dirty)
  const [editing, setEditing] = useState(false)
  const looks = <LookSwitch look={look} onChange={setLook} />
  if (look === "sheet") return <><VatMonthSheet work={work} looks={looks} choose={choose} /><LeaveGuardDialog guard={guard} /></>
  const writes = work.saved?.state !== "posted" || editing
  const equation = monthEquation(month.figures, writes && work.saved?.state !== "posted" ? work.total : "0.00")
  // A marked document stands apart from its month: it is shown as it was, and can be taken back.
  if (work.marked) return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="vat-month">
      <Back>{t("back")}</Back>
      <Failed text={work.failed} />
      <Block testId="vat-marked">
        <div className="flex flex-wrap items-center gap-4"><Picture name="tax" from="accounting" size="lg" /><div className="min-w-0 flex-1 basis-60"><h1 className="break-words text-2xl font-extrabold leading-tight text-muted-foreground line-through">{t("markedTitle", { number: work.saved!.number, month: monthWord(month.month, "name", true), plain: monthWord(month.month, "of") })}</h1><p className="text-muted-foreground">{t("markedText", { sum: manat(work.saved!.amount), count: work.saved!.lines.length })}</p></div>{looks}</div>
        <div className="mt-4 flex flex-wrap gap-2.5">{answer.mayWrite && <Button className="min-h-11" disabled={work.busy} onClick={() => void work.press("unmark")} data-testid="vat-unmark"><Undo2 className="size-4" aria-hidden /> {t("unmark")}</Button>}<Button variant="outline" className="min-h-11" onClick={() => choose({ month: month.month })} data-testid="vat-to-month">{t("toMonth", { month: monthWord(month.month, "of", true), plain: monthWord(month.month, "of") })}</Button></div>
      </Block>
    </div>
  )
  const waiting = [month.waits, month.lost].some((one) => one.count > 0) || (month.buyers !== null && units(month.buyers) > 0n)
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="vat-month">
      <Back>{t("back")}</Back>
      <section className={cn(BLOCK, "space-y-4")}>
        <div className="flex flex-wrap items-center gap-4">
          <Picture name="tax" from="accounting" size="lg" />
          <div className="min-w-0 flex-1 basis-56">
            <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="vat-title">{t("title", { month: monthWord(month.month, "of", true), plain: monthWord(month.month, "of") })}</h1>
            {answer.legalEntities.length > 1
              ? <div><select value={month.legalEntityId} aria-label={t("organization")} onChange={(event) => choose({ organization: event.target.value })} className="mt-1 h-9 max-w-full rounded-lg border border-input bg-background px-2.5 text-sm" data-testid="vat-organization">{answer.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></div>
              : <p className="text-muted-foreground">{month.legalEntityName}</p>}
            <GuideButton guide={guide} />
          </div>
          {looks}
        </div>
        <Months month={month} now={answer.now} onPick={(next) => choose({ month: next })} />
        <Equation month={month} equation={equation} now={answer.now} posted={work.posted} />
      </section>
      <GuidePanel guide={guide} />
      <Failed text={failed} />
      <Failed text={work.failed} />
      {work.posted && !editing && work.late.length > 0 && <Late work={work} now={answer.now} />}
      {writes ? <Offset work={work} now={answer.now} onStop={work.posted ? () => setEditing(false) : null} read={read} /> : <Done work={work} now={answer.now} onEdit={() => setEditing(true)} />}
      {waiting && !work.posted && <Waiting month={month} />}
      {month.off.length > 0 && <WrittenOffList month={month} />}
      {work.posted && <Sources month={month} />}
      <LeaveGuardDialog guard={guard} />
    </div>
  )
}

const STATE_TONE: Record<MonthState, string> = { posted: "text-emerald-700 dark:text-emerald-300", waits: GO, goes: "text-muted-foreground", empty: "text-muted-foreground" }
/** The strip of months: where the offset is posted, and where it waits. */
function Months({ month, now, onPick }: { month: VatMonth; now: string; onPick: (month: string) => void }) {
  const t = useTranslations("erpWork.vatMonth")
  const word = useMonthWords(now)
  const strip = useRef<HTMLDivElement>(null)
  // On a phone the strip is wider than the screen: the open month is brought into it.
  useEffect(() => {
    const box = strip.current, on = box?.querySelector<HTMLElement>("[aria-pressed=true]")
    if (box && on) box.scrollLeft = on.offsetLeft - box.offsetLeft - 56
  }, [])
  const first = month.months[0].month, last = month.months[month.months.length - 1].month
  const arrow = (to: string, name: "earlier" | "later", icon: ReactNode) => <button type="button" onClick={() => onPick(to)} className={cn("inline-flex min-h-8 items-center gap-1 rounded-lg text-sm font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", GO)} data-testid={`vat-${name}`}>{icon}</button>
  return (
    <div>
      <div ref={strip} className="flex gap-2.5 max-sm:-mx-4 max-sm:overflow-x-auto max-sm:px-4 max-sm:pb-1" data-testid="vat-months">
        {month.months.map((one) => (
          <button key={one.month} type="button" aria-pressed={one.month === month.month} onClick={() => { if (one.month !== month.month) onPick(one.month) }} data-testid={`month-${one.month}`} data-state={one.state}
            className={cn("min-h-16 min-w-0 flex-1 rounded-2xl border-2 px-3.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:min-w-32", one.month === month.month ? "border-primary bg-primary/8" : "border-transparent bg-muted/60 hover:border-border")}>
            <b className="block break-words leading-snug">{word(one.month, "name", true)}</b><span className={cn("text-sm font-semibold", STATE_TONE[one.state])}>{t(`states.${one.state}`)}</span>
          </button>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between gap-3">
        {arrow(monthBy(first, -1), "earlier", <><ChevronLeft className="size-4" aria-hidden /> {t("earlier")}</>)}
        {last < now.slice(0, 7) && arrow(monthBy(last, 1), "later", <>{t("later")} <ChevronRight className="size-4" aria-hidden /></>)}
      </div>
    </div>
  )
}

const reportOf = (month: VatMonth, report: AccountReport, account: string) => ledgerAddress(report, { from: `${month.month}-01`, to: month.on, organization: month.legalEntityId, settings: { ...NO_SETTINGS, account } })

/** One line of tiles stands only where every sum fits its tile: on a narrower page the same figures go one under another.
 *  Whole class names, so that the styles of every step are built. */
const IN_LINE = [
  { from: 56, box: "@[56rem]:flex-row @[56rem]:gap-2.5", tile: "@[56rem]:block", term: "@[56rem]:flex-1", due: "@[56rem]:flex-[1.3]", sign: "@[56rem]:block", inside: "@[56rem]:hidden" },
  { from: 66, box: "@[66rem]:flex-row @[66rem]:gap-2.5", tile: "@[66rem]:block", term: "@[66rem]:flex-1", due: "@[66rem]:flex-[1.3]", sign: "@[66rem]:block", inside: "@[66rem]:hidden" },
  { from: 78, box: "@[78rem]:flex-row @[78rem]:gap-2.5", tile: "@[78rem]:block", term: "@[78rem]:flex-1", due: "@[78rem]:flex-[1.3]", sign: "@[78rem]:block", inside: "@[78rem]:hidden" },
  { from: 90, box: "@[90rem]:flex-row @[90rem]:gap-2.5", tile: "@[90rem]:block", term: "@[90rem]:flex-1", due: "@[90rem]:flex-[1.3]", sign: "@[90rem]:block", inside: "@[90rem]:hidden" },
] as const

/** How wide the page has to be, in rem, for these sums in one line: a digit takes 0.65rem, in the last tile 0.76rem, a tile keeps 1.75rem for its edges. */
export function lineOfTiles(sums: string[], due: string) {
  const longest = Math.max(...sums.map((sum) => sum.length))
  const tile = Math.max(longest * 0.65 + 1.75, (due.length * 0.76 + 1.75) / 1.3)
  const needs = tile * (sums.length + 1.3) + sums.length * 1.95 + 2.5
  return IN_LINE.find((one) => one.from >= needs + 0.5) ?? IN_LINE[IN_LINE.length - 1]
}

/** The sum of the month in one line, by the entries of 521.02 (rule I-01); what a person wrote by hand stands apart. */
function Equation({ month, equation, now, posted }: { month: VatMonth; equation: ReturnType<typeof monthEquation>; now: string; posted: boolean }) {
  const t = useTranslations("erpWork.vatMonth.sum")
  const word = useMonthWords(now)
  const negative = (sum: string) => sum.startsWith("-")
  const plain = (sum: string) => sum.replace(/^-/, "")
  const terms: { key: string; sign: "+" | "−" | ""; name: string; sum: string; good?: boolean; report: [AccountReport, string] }[] = [
    { key: "opening", sign: "", name: t(negative(equation.opening) ? "openingOver" : "opening", { month: word(monthBy(month.month, -1), "from", true), plain: word(monthBy(month.month, -1), "from") }), sum: negative(equation.opening) ? `-${plain(equation.opening)}` : equation.opening, report: ["card", "521.02"] },
    { key: "charged", sign: "+", name: t("charged"), sum: equation.charged, report: ["analysis", "521.02"] },
    ...(isZero(equation.returned) ? [] : [{ key: "returned", sign: "−" as const, name: t("returned"), sum: equation.returned, report: ["analysis", "521.02"] as [AccountReport, string] }]),
    { key: "taken", sign: "−", name: t(posted ? "taken" : "takes"), sum: equation.taken, good: true, report: ["analysis", "521.02"] },
    { key: "paid", sign: "−", name: t("paid"), sum: equation.paid, report: ["analysis", "521.02"] },
    ...(isZero(equation.other) ? [] : [{ key: "other", sign: negative(equation.other) ? "−" as const : "+" as const, name: t("other"), sum: plain(equation.other), report: ["card", "521.02"] as [AccountReport, string] }]),
  ]
  const over = negative(equation.due)
  const total = manat(plain(equation.due))
  const line = lineOfTiles(terms.map((one) => figure(one.sum)), total)
  const cell = cn("flex min-w-0 items-baseline justify-between gap-3 rounded-2xl px-3.5 py-3", line.tile)
  const sign = (text: string, key: string) => <span key={key} aria-hidden className={cn("hidden self-center text-center text-xl font-bold text-muted-foreground", line.sign)}>{text}</span>
  return (
    <div className={cn("flex flex-col gap-2", line.box)} data-testid="vat-equation">
      {terms.flatMap((one) => [
        ...(one.sign ? [sign(one.sign, `${one.key}-sign`)] : []),
        <Link key={one.key} href={reportOf(month, ...one.report)} className={cn(cell, "transition-colors hover:ring-2 hover:ring-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", line.term, one.good ? "bg-emerald-600/12" : "bg-muted/60")} data-testid={`sum-${one.key}`}>
          <span className="block text-sm leading-snug text-muted-foreground"><span className={line.inside} aria-hidden>{one.sign ? `${one.sign} ` : ""}</span>{one.name}</span><b className={cn("block whitespace-nowrap text-xl font-extrabold tabular-nums", one.good && "text-emerald-800 dark:text-emerald-300")}>{figure(one.sum)}</b>
        </Link>,
      ])}
      {sign("=", "equals")}
      <Link href={reportOf(month, "card", "521.02")} className={cn(cell, "transition-colors hover:ring-2 hover:ring-primary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", line.due, over ? "bg-emerald-600/12" : "bg-primary/10")} data-testid="sum-due">
        <span className="block text-sm leading-snug text-muted-foreground">{t(over ? "over" : "due")}</span><b className={cn("block whitespace-nowrap text-2xl font-extrabold tabular-nums", over ? "text-emerald-800 dark:text-emerald-300" : GO)}>{total}</b>
      </Link>
    </div>
  )
}

const paidPart = (row: OffsetRow) => { const total = units(row.total); return total <= 0n ? 100 : Math.max(0, Math.min(100, Number((units(row.settled) * 100n) / total))) }

function PaidTag({ row }: { row: OffsetRow }) {
  const t = useTranslations("erpWork.vatMonth")
  const part = paidPart(row)
  return row.byAdvance ? <Tag tone="good">{t("byAdvance")}</Tag> : part >= 100 ? <Tag tone="good">{t("paidWhole")}</Tag> : <Tag tone="hot">{t("paidPart", { part })}</Tag>
}

/** One invoice: what was paid of it, and — pressed — the figures and the sum to take. */
function Line({ work, line, now }: { work: VatWork; line: DraftRow; now: string }) {
  const t = useTranslations("erpWork.vatMonth")
  const nameOf = useInvoiceName(now)
  // One that has just been added has no sum yet: it opens to be given one.
  const [open, setOpen] = useState(!line.typed.amount)
  const row = line.row!
  /** Goods of it went back after its VAT had been taken: the sum returns to what is owed (card 040). */
  const below = row.returned === true && line.typed.amount.startsWith("-")
  const wrong = work.has(line.key, "amount") || work.has(line.key, "document")
  const shown = open || wrong
  const vat = (sum: string, tax: string) => t("withVat", { sum: figure(sum), vat: figure(tax) })
  return (
    <li className={cn("rounded-2xl", shown && "bg-muted/60")} data-testid={`vat-line-${line.key}`}>
      <button type="button" aria-expanded={shown} onClick={() => setOpen((before) => !before)} className="flex w-full flex-wrap items-center gap-x-3.5 gap-y-2 rounded-2xl p-2.5 text-left hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[52rem]:grid @[52rem]:grid-cols-[2.75rem_minmax(0,1.4fr)_minmax(0,1fr)_9.5rem_8rem]">
        <Badge name={row.counterpartyName} />
        <span className="min-w-0 flex-1 basis-24"><b className="block break-words leading-snug">{row.counterpartyName}</b><span className="block text-sm text-muted-foreground">{nameOf(row.document)}{row.services ? ` · ${t(row.goods ? "goodsAndService" : "service")}` : ""}</span></span>
        {below ? <span className="min-w-0 text-sm leading-snug text-muted-foreground @max-[52rem]:order-3 @max-[52rem]:w-full @max-[52rem]:pl-[3.6rem]" data-testid={`vat-returned-${line.key}`}>{t("returnedText")}</span> : <span className="min-w-0 @max-[52rem]:order-3 @max-[52rem]:w-full @max-[52rem]:pl-[3.6rem]">
          <span className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-border/70" aria-hidden><span className="block h-full rounded-full bg-emerald-600" style={{ width: `${paidPart(row)}%` }} /></span>
          <span className="mt-1 block text-sm tabular-nums text-muted-foreground">{t("paidOf", { paid: figure(row.settled), total: figure(row.total) })}</span>
        </span>}
        <span className="@max-[52rem]:order-2 @max-[52rem]:w-full @max-[52rem]:pl-[3.6rem] @[52rem]:text-right">{below ? <Tag tone="hot">{t("returnedTag")}</Tag> : <PaidTag row={row} />}</span>
        <b className="whitespace-nowrap text-right text-lg font-extrabold tabular-nums @max-[52rem]:ml-auto" data-testid={`vat-amount-${line.key}`}>{(line.typed.amount || "0,00").replace("-", "−")} ₼</b>
      </button>
      {shown && (
        <div className="grid gap-x-6 gap-y-3 px-3.5 pb-3.5 pt-1 @[36rem]:grid-cols-2 @[52rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] @[52rem]:items-end @[52rem]:pl-[4.1rem]" data-testid={`vat-open-${line.key}`}>
          <div><span className="block text-sm text-muted-foreground">{t("chargedName")}</span><b className="tabular-nums">{vat(row.charged, row.chargedVat)}</b></div>
          <div><span className="block text-sm text-muted-foreground">{t("paidName")}</span><b className="tabular-nums">{vat(row.paid, row.paidVat)}</b></div>
          <label className="block text-sm text-muted-foreground">{t("toTake")}<Input value={line.typed.amount} inputMode="decimal" disabled={!work.editable} onChange={(event) => work.type(line.key, "amount", event.target.value)} className={cn("mt-1 h-11 bg-card text-right text-base font-semibold tabular-nums text-foreground @[52rem]:w-40", work.has(line.key, "amount") && PROBLEM_FIELD)} autoComplete="off" data-testid={`vat-take-${line.key}`} /></label>
          {work.editable && <Button variant="outline" className="min-h-11 bg-card" onClick={() => work.drop(line.key)} data-testid={`vat-skip-${line.key}`}>{t("skip")}</Button>}
          {work.has(line.key, "amount") && <div className="col-span-full"><FieldProblem text={t("problems.amount")} testId={`vat-problem-${line.key}`} /></div>}
          {work.has(line.key, "document") && <div className="col-span-full"><FieldProblem text={t("problems.invoice")} testId={`vat-problem-${line.key}`} /></div>}
        </div>
      )}
    </li>
  )
}

/** «Какой НДС зачитываем?»: the table of the document as a person reads it, before it is posted or while it is corrected. */
function Offset({ work, now, onStop, read }: { work: VatWork; now: string; onStop: (() => void) | null; read: () => Promise<void> }) {
  const t = useTranslations("erpWork.vatMonth")
  const nameOf = useInvoiceName(now)
  const word = useMonthWords(now)
  const [picking, setPicking] = useState(false)
  const { rows, skipped, month, busy, editable, posted, total } = work
  const named = rows.filter((one) => one.row)
  const goes = month.state === "goes"
  if (!named.length && !skipped.length && !posted && !work.saved && !picking) {
    return (
      <Block testId="vat-nothing">
        <div className="flex flex-wrap items-center gap-4"><Picture name="term" from="accounting" /><div className="min-w-0 flex-1 basis-60"><h2 className="text-xl font-extrabold leading-tight">{t(goes ? "nothingYet" : "nothing", { month: word(month.month, "at"), first: word(month.month, "at", true) })}</h2><p className="text-muted-foreground">{t("nothingText")}</p></div>
          {editable && <Button variant="outline" className="min-h-11" onClick={() => setPicking(true)} data-testid="vat-add">{t("add")}</Button>}</div>
      </Block>
    )
  }
  return (
    <Block testId="vat-offset">
      <div className="mb-2 flex flex-wrap items-start justify-between gap-3 border-b pb-3"><div className="min-w-0 flex-1 basis-72"><h2 className="text-xl font-extrabold leading-tight">{t("which")}</h2><p className="text-muted-foreground">{t("whichText")}</p></div>{work.saved && !posted && <Tag testId="vat-draft">{t("draft", { number: work.saved.number })}</Tag>}</div>
      <ul className="grid gap-1">{named.map((line) => <Line key={line.key} work={work} line={line} now={now} />)}</ul>
      {!named.length && <p className="py-3 text-muted-foreground" data-testid="vat-empty">{t("emptyTable")}</p>}
      {skipped.length > 0 && (
        <div className="mt-3 rounded-2xl border border-dashed px-3.5 py-2.5" data-testid="vat-skipped"><b className="text-sm">{t("skipped")}</b>
          <ul>{skipped.map((one) => <li key={one.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1"><span className="min-w-0 flex-1 basis-44 break-words text-sm text-muted-foreground">{one.row!.counterpartyName}, {nameOf(one.row!.document)} · <span className="whitespace-nowrap tabular-nums">{one.typed.amount} ₼</span></span><Button variant="ghost" size="sm" className={cn("min-h-9", GO)} onClick={() => work.bring(one.key)} data-testid={`vat-bring-${one.key}`}>{t("bringBack")}</Button></li>)}</ul></div>
      )}
      {picking && <InvoicePick work={work} onClose={() => setPicking(false)} onPick={(row) => { const key = work.add(); work.name(key, row); setPicking(false) }} />}
      {goes && <p className="mt-3 rounded-2xl bg-primary/10 px-4 py-3 text-sm leading-snug" data-testid="vat-early">{t("early", { month: word(month.month, "name", true) })}</p>}
      {editable && (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2.5">
          {onStop && <Button variant="ghost" className="min-h-12 max-sm:flex-1" onClick={() => { if (work.dirty) void read(); else onStop() }} data-testid="vat-cancel">{t("cancel")}</Button>}
          {!picking && <Button variant="outline" className="min-h-12 max-sm:flex-1" onClick={() => setPicking(true)} data-testid="vat-add">{t("add")}</Button>}
          {work.saved && !posted && <Button variant="outline" className="min-h-12 max-sm:flex-1" disabled={busy} onClick={() => void work.fill()} data-testid="vat-fill">{t("gather")}</Button>}
          <Button className="min-h-12 px-7 text-base max-sm:w-full" disabled={busy || (!posted && !isSum(total))} onClick={() => void work.write("post")} data-testid="vat-post">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t(posted ? "postAgain" : "post", { sum: manat(total) })}</Button>
        </div>
      )}
    </Block>
  )
}

/** Paid for this month after its document was posted (rule I-06): the next one takes it by itself, or this one is posted anew. */
function Late({ work, now }: { work: VatWork; now: string }) {
  const t = useTranslations("erpWork.vatMonth.late")
  const word = useMonthWords(now)
  const nameOf = useInvoiceName(now)
  const { late, joined, month, busy } = work
  const next = monthBy(month.month, 1)
  const sum = offsetTotal(late)
  const [taking, setTaking] = useState(false)
  const card = "min-h-20 rounded-2xl border-2 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
  return (
    <section className={cn(BLOCK, "border-2 border-primary/60")} data-testid="vat-late">
      <div className="mb-4 flex flex-wrap items-start gap-4"><Picture name="pay" from="accounting" /><div className="min-w-0 flex-1 basis-60"><h2 className="text-xl font-extrabold leading-tight">{t("title", { count: late.length, month: word(month.month, "into", true), plain: word(month.month, "into") })}</h2>
        <p className="text-muted-foreground">{late.length === 1 ? t("one", { name: late[0].counterpartyName, invoice: nameOf(late[0].document), sum: manat(sum) }) : t("several", { count: late.length, sum: manat(sum) })}</p></div></div>
      <div className="grid gap-3 @[44rem]:grid-cols-2">
        <button type="button" aria-pressed={!taking} onClick={() => setTaking(false)} className={cn(card, !taking ? "border-primary bg-primary/8" : "border-border hover:border-foreground/30")} data-testid="vat-late-next"><b className="block leading-snug">{t("next", { month: word(next, "at", true), plain: word(next, "at") })}</b><span className="mt-1 block text-sm leading-snug text-muted-foreground">{t("nextText", { month: word(next, "of"), plain: word(next, "from") })}</span></button>
        {work.editable && <button type="button" aria-pressed={taking} onClick={() => setTaking(true)} className={cn(card, taking ? "border-primary bg-primary/8" : "border-border hover:border-foreground/30")} data-testid="vat-late-here"><b className="block leading-snug">{t("here", { month: word(month.month, "into", true), plain: word(month.month, "into") })}</b><span className="mt-1 block text-sm leading-snug text-muted-foreground">{t("hereText", { count: joined.length, sum: manat(offsetTotal(joined)) })}</span></button>}
      </div>
      {taking && <div className="mt-4 flex justify-end"><Button className="min-h-12 px-7 text-base max-sm:w-full" disabled={busy} onClick={() => void work.takeLate()} data-testid="vat-late-post">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("post", { sum: manat(offsetTotal(joined)) })}</Button></div>}
    </section>
  )
}

/** What a line wrote: the VAT taken, or — of goods that went back — given back to what is owed. */
function Entry({ debit, credit }: { debit: string | null; credit: string | null }) {
  const t = useTranslations("erpWork.vatMonth")
  return <span className="flex items-center gap-2" aria-label={t("entry", { debit: debit ?? "—", credit: credit ?? "—" })}><span className={ACCOUNT}>{debit ?? "—"}</span><span className={GO} aria-hidden>←</span><span className={ACCOUNT}>{credit ?? "—"}</span></span>
}
const ACCOUNT = "rounded-lg border bg-card px-2 py-0.5 text-sm font-semibold tabular-nums"
/** «Зачёт проведён»: each invoice with the account its VAT came off (rules P-05, P-08). */
function Done({ work, now, onEdit }: { work: VatWork; now: string; onEdit: () => void }) {
  const t = useTranslations("erpWork.vatMonth")
  const words = useTranslations("erpDocuments")
  const nameOf = useInvoiceName(now)
  const { day } = useDays()
  const [more, setMore] = useState(false)
  const saved = work.saved!
  const quiet = work.commands.filter((one): one is "unpost" | "mark" => one === "unpost" || one === "mark")
  const rowOf = new Map(saved.lines.map((line) => [line.settlementDocumentId, line]))
  return (
    <Block testId="vat-done">
      <div className="mb-3.5 flex flex-wrap items-start justify-between gap-x-4 gap-y-2"><div className="min-w-0 flex-1 basis-60"><h2 className="text-xl font-extrabold leading-tight">{t("done")}</h2><p className="text-muted-foreground">{t("doneText", { number: saved.number, day: day(saved.date), count: saved.lines.length })}</p></div><Tag tone="good" testId="vat-state">{t("states.posted")}</Tag></div>
      {!work.month.written.length && <p className="rounded-2xl bg-muted/60 p-4 text-muted-foreground" data-testid="vat-done-empty">{t("doneEmpty")}</p>}
      <ul className="grid gap-2">{work.month.written.map((one) => {
        const row = rowOf.get(one.settlementDocumentId)
        return (
          <li key={`${one.settlementDocumentId}|${one.account}`} className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-2xl bg-muted/60 p-3" data-testid={`vat-written-${one.settlementDocumentId}`}>
            <Badge name={row?.counterpartyName ?? ""} />
            <span className="min-w-0 flex-1 basis-44"><b className="block break-words leading-snug">{row?.counterpartyName}</b><span className="block text-sm text-muted-foreground">{row && nameOf(row.document)}{row?.byAdvance ? ` · ${t("byAdvance")}` : one.amount.startsWith("-") ? ` · ${t("returnedTag")}` : row && paidPart(row) < 100 ? ` · ${t("paidPart", { part: paidPart(row) })}` : ""}</span></span>
            <Entry debit={one.amount.startsWith("-") ? one.account : "521.02"} credit={one.amount.startsWith("-") ? "521.02" : one.account} />
            <b className="ml-auto min-w-28 whitespace-nowrap text-right text-lg font-extrabold tabular-nums">{manat(one.amount)}</b>
          </li>
        )
      })}</ul>
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2.5">
        {work.editable && <Button variant="outline" className="min-h-11 max-sm:flex-1" onClick={onEdit} data-testid="vat-edit">{t("edit")}</Button>}
        <Button variant="outline" className="min-h-11 max-sm:flex-1" aria-expanded={more} onClick={() => setMore((before) => !before)} data-testid="vat-more">{t("more")} <ChevronDown className="size-4" aria-hidden /></Button>
      </div>
      {more && <div className="mt-2.5 flex flex-wrap justify-end gap-2.5" data-testid="vat-commands">
        <Button asChild variant="outline" className="min-h-11 max-sm:w-full"><Link href={entriesAddress(saved.id)} data-testid="vat-entries"><NotebookText className="size-4" aria-hidden /> {words("commands.entries")}</Link></Button>
        {quiet.map((one) => <Button key={one} variant="outline" className="min-h-11 max-sm:w-full" disabled={work.busy} onClick={() => void work.press(one)} data-testid={`vat-${one}`}>{one === "mark" ? <Trash2 className="size-4" aria-hidden /> : <Undo2 className="size-4" aria-hidden />} {words(`commands.${one}`)}</Button>)}
      </div>}
    </Block>
  )
}

/** «Что в этом месяце не зачтётся?» (rules P-04, P-06a, I-01): each sum with its reason and what to do. */
function Waiting({ month }: { month: VatMonth }) {
  const t = useTranslations("erpWork.vatMonth.wait")
  const [open, setOpen] = useState<"waits" | "lost" | null>(null)
  const buyers = month.buyers !== null && units(month.buyers) > 0n
  const cards = [month.waits.count > 0, month.lost.count > 0, buyers].filter(Boolean).length
  const head = (picture: string, from: "accounting" | "warehouse", sum: string, text: string) => <div className="flex items-start gap-3.5"><Picture name={picture} from={from} /><div className="min-w-0"><b className="block text-2xl font-extrabold leading-tight tabular-nums">{manat(sum)}</b><span className="block text-sm leading-snug text-muted-foreground">{text}</span></div></div>
  const card = (key: "waits" | "lost", picture: string, of: WaitingVat) => of.count > 0 && (
    <section className={cn(BLOCK, "flex flex-col")} data-testid={`vat-${key}`}>
      {head(picture, "accounting", of.total, t(`${key}.name`, { count: of.count }))}
      <p className="mb-3 mt-2.5 flex-1 text-sm leading-snug text-muted-foreground">{t(`${key}.text`)}</p>
      <Button variant="outline" className="min-h-11 w-full" aria-expanded={open === key} onClick={() => setOpen((before) => (before === key ? null : key))} data-testid={`vat-show-${key}`}>{t(open === key ? "hide" : "show", { count: of.count })}</Button>
    </section>
  )
  return (
    <div className="space-y-3 pt-1" data-testid="vat-waiting">
      <h2 className="px-1 text-xl font-extrabold leading-tight">{t("title")}</h2>
      <div className={cn("grid gap-3", cards === 3 ? "@[56rem]:grid-cols-3" : cards === 2 && "@[44rem]:grid-cols-2")}>
        {card("waits", "term", month.waits)}
        {card("lost", "cash", month.lost)}
        {buyers && (
          <section className={cn(BLOCK, "flex flex-col")} data-testid="vat-buyers">
            {head("sale", "warehouse", month.buyers!, t("buyers.name"))}
            <p className="mb-3 mt-2.5 flex-1 text-sm leading-snug text-muted-foreground">{t("buyers.text")}</p>
            <Button asChild variant="outline" className="min-h-11 w-full"><Link href={`${DEBTS_PAGE}?${ORGANIZATION_PARAM}=${encodeURIComponent(month.legalEntityId)}`} data-testid="vat-who-owes">{t("buyers.show")}</Link></Button>
          </section>
        )}
      </div>
      {open && <WaitingList of={month[open]} pays={open === "waits"} />}
    </div>
  )
}
/** «Списание НДС» of the month: the VAT nobody will take any more (card 040a). */
function WrittenOffList({ month }: { month: VatMonth }) {
  const t = useTranslations("erpWork.vatMonth.off")
  const { day } = useDays()
  const total = month.off.reduce((sum, one) => sum + units(one.vat), 0n)
  return (
    <Block testId="vat-off">
      <div className="mb-2 flex flex-wrap items-center gap-3.5"><Picture name="writeoff" size="sm" /><div className="min-w-0 flex-1 basis-48"><h2 className="text-lg font-bold leading-tight">{t("title")}</h2><p className="text-sm leading-snug text-muted-foreground">{t("text")}</p></div><b className="whitespace-nowrap text-xl font-extrabold tabular-nums" data-testid="vat-off-total">{manat(fromUnits(total, SCALE.money))}</b></div>
      <ul className="grid gap-1">{month.off.map((one) => (
        <li key={one.id}><Link href={`${WRITEOFF_PAGE}/${one.id}`} className="flex flex-wrap items-center gap-x-3.5 gap-y-1 rounded-2xl p-2 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`vat-off-${one.id}`}>
          <Badge name={one.counterpartyName} /><span className="min-w-0 flex-1 basis-44"><b className="block break-words leading-snug">{one.counterpartyName}</b><span className={cn("text-sm", GO)}>{t("document", { number: shortNumber(one.number), day: day(one.date), receipt: shortNumber(one.receiptNumber) })}</span></span>
          <b className="ml-auto whitespace-nowrap tabular-nums">{manat(one.vat)}</b></Link></li>
      ))}</ul>
    </Block>
  )
}
function WaitingList({ of, pays }: { of: WaitingVat; pays: boolean }) {
  const t = useTranslations("erpWork.vatMonth.wait")
  const words = useTranslations("erpWork.vatMonth")
  const { day } = useDays()
  const modules = useOrgModules()
  const mayPay = useMayPay()
  const mayWriteOff = useMayWriteOff()
  const [all, setAll] = useState(false)
  const shown = all ? of.invoices : of.invoices.slice(0, 8)
  return (
    <Block testId="vat-waiting-list">
      <ul className="grid gap-1">{shown.map((one) => (
        <li key={one.id} className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-2xl p-2 hover:bg-muted/60" data-testid={`vat-waits-${one.id}`}>
          <Badge name={one.counterpartyName} />
          <span className="min-w-0 flex-1 basis-44"><b className="block break-words leading-snug">{one.counterpartyName}</b>{modules.has("warehouse") ? <Link href={`${DOCUMENT_PAGES.receipt}/${one.id}`} className={cn("text-sm hover:underline", GO)}>{words("invoice", { number: shortNumber(one.number), day: day(one.date) })}</Link> : <span className="text-sm text-muted-foreground">{words("invoice", { number: shortNumber(one.number), day: day(one.date) })}</span>}</span>
          <span className="text-right"><b className="block whitespace-nowrap tabular-nums">{manat(one.vat)}</b>{pays && <span className="block whitespace-nowrap text-sm tabular-nums text-muted-foreground">{t("debt", { sum: figure(one.debt) })}</span>}</span>
          {pays && mayPay && <Button asChild variant="outline" className="min-h-10 max-sm:w-full"><Link href={paymentsOf("receipt", one.id)[0].href}>{t("pay")}</Link></Button>}
          {mayWriteOff && <Button asChild variant="ghost" className={cn("min-h-10 max-sm:w-full", GO)}><Link href={writeoffOf(one.id)} data-testid={`vat-write-off-${one.id}`}>{t("writeOff")}</Link></Button>}
        </li>
      ))}</ul>
      {of.invoices.length > shown.length && <Button variant="ghost" className={cn("mt-2 min-h-11", GO)} onClick={() => setAll(true)} data-testid="vat-waits-all"><Plus className="size-4" aria-hidden /> {t("all", { count: of.invoices.length })}</Button>}
      {of.count > of.invoices.length && all && <p className="mt-2 text-sm text-muted-foreground">{t("rest", { count: of.count - of.invoices.length })}</p>}
    </Block>
  )
}

/** «Откуда цифры?» (rule I-01): each of them opens its account for the month. */
function Sources({ month }: { month: VatMonth }) {
  const t = useTranslations("erpWork.vatMonth.sources")
  const split = month.buyers !== null && month.splitAccount ? month.splitAccount : "211.01"
  const tiles = [
    ["charged", "turnover", "warehouse", reportOf(month, "analysis", "521.02"), `521.02 ← ${split}`], ["taken", "vat", "warehouse", reportOf(month, "card", "521.02"), "521.02 ← 241"],
    ["waits", "term", "accounting", reportOf(month, "account", "241"), "241.03, 241.04"], ["due", "bank", "accounting", reportOf(month, "account", "521.02"), "521.02"],
  ] as const
  return (
    <Block title={t("title")} testId="vat-sources">
      <div className="grid gap-2.5 @[34rem]:grid-cols-2 @[64rem]:grid-cols-4">{tiles.map(([key, picture, from, href, account]) => <Tile key={key} picture={picture} from={from} name={t(key)} text={t("account", { account })} href={href} testId={`vat-source-${key}`} />)}</div>
    </Block>
  )
}
