"use client"

/**
 * «Прибыль и налог» (ERP card 047l, rules D-15.1–D-15.8): how much a month earned and what it is made of, the year month by month, the profit tax counted from January. The figures live
 * with the documents; into the books they go when the month is closed.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Check, ChevronDown, ChevronLeft, ChevronRight, Loader2 } from "lucide-react"
import { FieldProblem } from "@/components/contracts/field-problem"
import { entriesAddress, usePlainAccount } from "@/components/erp/document-entries"
import { ledgerAddress } from "@/components/erp/ledger-state"
import { useLegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { paymentPage } from "@/components/erp/payment-state"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { PROFIT_PAGE } from "@/components/erp/profit-counted"
import { useMonthWords } from "@/components/erp/vat-month-parts"
import { BLOCK, Picture, Segments } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { readNumber } from "@/lib/erp/document-math"
import { NO_SETTINGS } from "@/lib/erp/ledger-reports"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { PROFIT_TAX_ACCOUNT, RETAINED_ACCOUNTS, less, type Ladder, type ResultGroup, type RetainedAccount } from "@/lib/erp/profit"
import type { ProfitPart, ProfitView } from "@/lib/erp/profit-store"
import { lastDayOf } from "@/lib/erp/vat-offset"
import { cn } from "@/lib/utils"

interface Answer { today: string; mayWrite: boolean; mayPay: boolean; view: ProfitView | null }
const nothing = (sum: string) => !/[1-9]/.test(sum)
const below = (sum: string) => sum.startsWith("-") && !nothing(sum)
/** A sum inside a sentence does not part at the end of a line. */
const whole = (sum: string) => manat(sum).replace(/\s/g, "\u00a0")
const GOOD = "text-emerald-700 dark:text-emerald-300", BAD = "text-red-700 dark:text-red-300"

export function ProfitPage({ filter }: { /** «Организация:» (rule A-04). */ filter?: ReactNode }) {
  const t = useTranslations("erpWork.profit")
  const guide = useScreenGuide("profit")
  const problemText = useErpProblem()
  const query = useSearchParams()
  const [organization] = useLegalEntityFilter()
  const [month, setMonth] = useState(query?.get("month") ?? "")
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [failed, setFailed] = useState("")
  const read = useCallback(() => erpRequest<Answer>(`/profit?${new URLSearchParams({ ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}), ...(month ? { month } : {}) })}`), [month, organization])
  useEffect(() => {
    let live = true
    read().then((next) => { if (live) { setAnswer(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [problemText, read])
  const again = async () => { try { setAnswer(await read()); setFailed("") } catch (error) { setFailed(problemText(error)) } }
  const choose = (next: string) => {
    setMonth(next)
    window.history.replaceState(null, "", `${PROFIT_PAGE}?${new URLSearchParams({ month: next, ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}) })}`)
  }
  const view = answer?.view
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="profit-page">
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name="profit" from="accounting" size="lg" />
        <div className="min-w-0 flex-1 basis-64">{answer && view?.begins ? <Title view={view} now={answer.today} /> : <><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="profit-title">{t("name")}</h1><p className="text-muted-foreground">{t("about")}</p></>}<GuideButton guide={guide} /></div>
        {filter}
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="profit-failed">{failed}</p>}
      {!answer ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("name")} /></div>
        : !view?.begins ? <Example /> : <Figures key={view.legalEntityId} view={view} answer={answer} onMonth={choose} onWritten={again} />}
    </div>
  )
}

/** «Ноябрь: заработали 12 400 ₼»: after the tax, where it is counted. */
function Title({ view, now }: { view: ProfitView; now: string }) {
  const t = useTranslations("erpWork.profit")
  const word = useMonthWords(now)
  const net = view.tax ? less(view.ladder.profit, view.tax.month) : view.ladder.profit, quiet = nothing(view.ladder.sold) && nothing(net)
  return (
    <>
      <h1 className="text-balance text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="profit-title">{t(quiet ? "titleNothing" : below(net) ? "titleLoss" : "titleProfit", { month: word(view.month, "name", true), sum: whole(net.replace("-", "")) })}</h1>
      <p className="text-muted-foreground">{t(view.tax ? "afterTax" : "beforeTax")}</p>
    </>
  )
}

function Figures({ view, answer, onMonth, onWritten }: { view: ProfitView; answer: Answer; onMonth: (month: string) => void; onWritten: () => Promise<void> }) {
  const t = useTranslations("erpWork.profit")
  return (
    <>
      <Year view={view} now={answer.today} onMonth={onMonth} />
      <div className="grid items-start gap-4 @[60rem]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="space-y-4"><Ladders view={view} now={answer.today} /></div>
        <div className="space-y-4">
          {view.settings ? (
            <>
              {view.operation ? <Standing view={view} answer={answer} /> : <section className={BLOCK}><p className="leading-snug text-muted-foreground" data-testid="profit-earlier">{t("countedFrom", { month: view.settings.from.split("-").reverse().join(".") })}</p></section>}
              {view.tax && <Tax key={`${view.month}|${view.note.notDeducted}|${view.note.losses}`} view={view} answer={answer} onWritten={onWritten} />}
              {view.month.endsWith("-12") && view.operation && <YearEnd view={view} />}
              {answer.mayWrite && <Settings key={`${view.month}|${view.usualRate}|${view.settings.retained}`} view={view} now={answer.today} onWritten={onWritten} />}
            </>
          ) : <Begin view={view} answer={answer} onWritten={onWritten} />}
        </div>
      </div>
    </>
  )
}

/** The year as twelve columns: each opens its month. A loss hangs under the line. */
function Year({ view, now, onMonth }: { view: ProfitView; now: string; onMonth: (month: string) => void }) {
  const t = useTranslations("erpWork.profit")
  const word = useMonthWords(now)
  const year = view.month.slice(0, 4), last = now.slice(0, 7)
  const sums = view.year.map((one) => Number(one.profit)), high = Math.max(0, ...sums), low = Math.min(0, ...sums), span = high - low || 1, anyClosed = view.year.some((one) => one.closed)
  const arrow = (to: number, name: "earlier" | "later", icon: ReactNode) => {
    const months = [view.begins ?? last, last], at = `${to}-${view.month.slice(5)}`, month = at < months[0] ? months[0] : at > months[1] ? months[1] : at
    const there = month.slice(0, 4) === String(to)
    return <button type="button" disabled={!there} onClick={() => onMonth(month)} aria-label={t(`year.${name}`)} className="grid size-11 place-items-center rounded-xl border hover:bg-muted disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`year-${name}`}>{icon}</button>
  }
  return (
    <section className={BLOCK} data-testid="profit-year">
      <div className="mb-3 flex items-center gap-2.5">
        <h2 className="min-w-0 flex-1 text-xl font-extrabold leading-snug">{t("year.title", { year })}</h2>
        {arrow(Number(year) - 1, "earlier", <ChevronLeft className="size-5" aria-hidden />)}{arrow(Number(year) + 1, "later", <ChevronRight className="size-5" aria-hidden />)}
      </div>
      <div className="grid grid-cols-12 gap-1 @[40rem]:gap-2.5" role="group" aria-label={t("year.title", { year })}>
        {Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, "0")}`).map((month) => {
          const own = view.year.find((one) => one.month === month), sum = Number(own?.profit ?? 0), name = word(month, "name", true).split(" ")[0]
          return (
            <button key={month} type="button" disabled={!own} aria-pressed={month === view.month} onClick={() => onMonth(month)} title={own ? `${name}: ${manat(own.profit)}` : undefined} data-testid={`profit-month-${month}`}
              className={cn("min-w-0 rounded-xl border-2 p-1 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 @[40rem]:p-2", month === view.month ? "border-primary bg-primary/8" : "border-transparent enabled:hover:bg-muted/70")}>
              <span className="relative block h-24" aria-hidden>
                <span className="absolute inset-x-0 border-t border-dashed" style={{ bottom: `${(-low / span) * 100}%` }} />
                {own && sum !== 0 && <span className={cn("absolute inset-x-[12%] mx-auto max-w-10", sum > 0 ? "rounded-t-md bg-emerald-600" : "rounded-b-md bg-primary")} style={{ height: `${Math.max(3, (Math.abs(sum) / span) * 100)}%`, ...(sum > 0 ? { bottom: `${(-low / span) * 100}%` } : { top: `${(high / span) * 100}%` }) }} />}
              </span>
              <b className="mt-1.5 block overflow-hidden whitespace-nowrap text-xs leading-tight @[40rem]:text-sm" aria-label={name}>{name.slice(0, 1)}<span className="hidden @[40rem]:inline">{name.slice(1, 3)}</span><span className="hidden @[56rem]:inline">{name.slice(3)}</span></b>
              <span className={cn("hidden whitespace-nowrap text-xs tabular-nums @[56rem]:block", sum < 0 ? BAD : "text-muted-foreground")}>{own ? figure(own.profit).replace(/,\d+$/, "") : "—"}</span>
              {anyClosed && <span className="mt-0.5 block h-3.5">{own?.closed && <Check className="mx-auto size-3.5 text-emerald-700 dark:text-emerald-300" aria-label={t("year.closed")} />}</span>}
            </button>
          )
        })}
      </div>
      <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-[3px] bg-emerald-600" aria-hidden />{t("year.earned")}</span>
        {low < 0 && <span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-[3px] bg-primary" aria-hidden />{t("year.lost")}</span>}
        {anyClosed && <span className="inline-flex items-center gap-1.5"><Check className="size-3.5 text-emerald-700 dark:text-emerald-300" aria-hidden />{t("year.closed")}</span>}
      </p>
    </section>
  )
}

interface Step { key: "sold" | "cost" | "markup" | "selling" | "office" | "otherIn" | "otherOut" | "profit" | "tax" | "net"; /** What it adds; of a total — where the ladder stands. */ sum: number; total?: boolean; shown: string; picture: string; groups?: readonly ResultGroup[] }
/** The steps from what was sold to what is left; a step of nothing is not told, the first two always are. */
function stepsOf(ladder: Ladder, tax: string | null): Step[] {
  const minus = (sum: string) => -Number(sum), after = [ladder.selling, ladder.office, ladder.otherIn, ladder.otherOut].some((one) => !nothing(one))
  const steps: (Step | null)[] = [
    { key: "sold", sum: Number(ladder.sold), shown: ladder.sold, picture: "warehouse/sale", groups: ["revenue", "vat"] },
    { key: "cost", sum: minus(ladder.cost), shown: ladder.cost, picture: "warehouse/cost", groups: ["cost"] },
    after ? { key: "markup", sum: Number(ladder.markup), total: true, shown: ladder.markup, picture: "" } : null,
    nothing(ladder.selling) ? null : { key: "selling", sum: minus(ladder.selling), shown: ladder.selling, picture: "accounting/carriage", groups: ["selling"] },
    nothing(ladder.office) ? null : { key: "office", sum: minus(ladder.office), shown: ladder.office, picture: "accounting/asset-building", groups: ["office"] },
    nothing(ladder.otherIn) ? null : { key: "otherIn", sum: Number(ladder.otherIn), shown: ladder.otherIn, picture: "accounting/in", groups: ["otherIn"] },
    nothing(ladder.otherOut) ? null : { key: "otherOut", sum: minus(ladder.otherOut), shown: ladder.otherOut, picture: "accounting/other", groups: ["otherOut"] },
    { key: "profit", sum: Number(ladder.profit), total: true, shown: ladder.profit, picture: "" },
    tax === null || nothing(tax) ? null : { key: "tax", sum: minus(tax), shown: tax, picture: "accounting/tax" },
    tax === null || nothing(tax) ? null : { key: "net", sum: Number(less(ladder.profit, tax)), total: true, shown: less(ladder.profit, tax), picture: "" },
  ]
  return steps.flatMap((one) => one ?? [])
}

function Ladders({ view, now }: { view: ProfitView; now: string }) {
  const t = useTranslations("erpWork.profit")
  const word = useMonthWords(now)
  const january = view.month.slice(5) === "01", [since, setSince] = useState(false), year = since && !january
  const from = year ? `${view.month.slice(0, 4)}-01-01` : `${view.month}-01`
  return (
    <section className={BLOCK} data-testid="profit-ladder">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className="text-xl font-extrabold leading-snug">{t("ladder.title")}</h2>
        {!january && <Segments label={t("ladder.period")} testId="ladder-period" value={year ? "year" : "month"} onPick={(key) => setSince(key === "year")} options={[{ key: "month", name: word(view.month, "name", true) }, { key: "year", name: t("ladder.january") }]} />}
      </div>
      <LadderRows key={from} ladder={year ? view.sinceJanuary : view.ladder} tax={view.tax && (year ? view.tax.of.tax : view.tax.month)} parts={year ? view.parts.january : view.parts.month}
        address={(account) => ledgerAddress("account", { from, to: lastDayOf(view.month), organization: view.legalEntityId, settings: { ...NO_SETTINGS, account, order: "sum", corrBySubaccounts: true } })} />
      <p className="mt-2 text-sm text-muted-foreground">{t("ladder.press")}</p>
    </section>
  )
}

/** The ladder: each step is a bar from where the sum stood to where it went; pressed, it says what it is made of. */
function LadderRows({ ladder, tax, parts, address }: { ladder: Ladder; tax: string | null; parts: readonly ProfitPart[]; address?: (account: string) => string }) {
  const t = useTranslations("erpWork.profit")
  const plain = usePlainAccount()
  const [open, setOpen] = useState<string | null>(null)
  const steps = stepsOf(ladder, tax)
  const runs = steps.reduce<{ from: number; to: number }[]>((all, one) => { const before = all.at(-1)?.to ?? 0; return [...all, one.total ? { from: 0, to: one.sum } : { from: before, to: before + one.sum }] }, [])
  const low = Math.min(0, ...runs.flatMap((one) => [one.from, one.to])), high = Math.max(0, ...runs.flatMap((one) => [one.from, one.to])), span = high - low || 1
  return (
    <ul className="grid gap-1">
      {steps.map((step, index) => {
        const run = runs[index], left = ((Math.min(run.from, run.to) - low) / span) * 100, width = (Math.abs(run.to - run.from) / span) * 100
        const own = parts.filter((one) => step.groups?.includes(one.group)), opens = own.length > 0 && Boolean(address)
        const back = step.key === "tax" && below(step.shown), sign = step.total ? "" : step.sum < 0 ? "− " : step.key === "sold" ? "" : "+ "
        const inside = (
          <>
            <span className="flex items-center gap-3">
              {step.picture ? <Picture name={step.picture} size="sm" /> : <span className="w-1 self-stretch rounded-full bg-foreground/70" aria-hidden />}
              <span className="min-w-0 flex-1"><b className={cn("flex items-center gap-1.5 leading-snug", step.total ? "text-lg font-extrabold" : "font-bold")}>{t(back ? "rows.taxBack.name" : `rows.${step.key}.name`)}{opens && <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open === step.key && "rotate-180")} aria-hidden />}</b>{!step.total && <span className="block text-sm leading-snug text-muted-foreground">{t(back ? "rows.taxBack.text" : `rows.${step.key}.text` as never)}</span>}</span>
              <b className={cn("whitespace-nowrap tabular-nums", step.total ? "text-xl font-extrabold" : "text-lg font-bold", step.total && step.key !== "markup" && (step.sum < 0 ? BAD : step.sum > 0 && GOOD))}>{sign}{manat(step.total ? step.shown : step.shown.replace("-", ""))}</b>
            </span>
            <span className="relative mt-2 block h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden><span className={cn("absolute inset-y-0 rounded-full", step.total ? (step.sum < 0 ? "bg-red-600" : step.key === "markup" ? "bg-foreground/60" : "bg-emerald-600") : step.sum < 0 ? "bg-primary" : "bg-emerald-600/70")} style={{ left: `${left}%`, width: `${Math.max(width, step.sum ? 0.8 : 0)}%` }} /></span>
          </>
        )
        return (
          <li key={step.key} data-testid={`step-${step.key}`} className={cn(step.total && index < steps.length && "mt-1 border-t pt-1")}>
            {opens ? <button type="button" aria-expanded={open === step.key} onClick={() => setOpen(open === step.key ? null : step.key)} className="-mx-2 block w-[calc(100%+1rem)] rounded-xl px-2 py-2.5 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{inside}</button> : <div className="py-2.5">{inside}</div>}
            {open === step.key && address && (
              <ul className="mb-2 divide-y rounded-2xl bg-muted/50 px-4" data-testid={`parts-${step.key}`}>
                {own.map((part) => (
                  <li key={`${part.account}|${part.article ?? ""}`}><Link href={address(part.account)} className="flex min-h-11 items-center justify-between gap-4 py-2 hover:underline"><span className="min-w-0 break-words leading-snug">{part.group === "vat" ? t("inside.vat") : part.article === null ? plain(part.account, part.name) : part.article || t("inside.noArticle")}</span><b className="whitespace-nowrap font-semibold tabular-nums">{manat(part.sum)}</b></Link></li>
                ))}
              </ul>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** Whether the month stands in the books: what is shown is live, what is written waits for the closing. */
function Standing({ view, answer }: { view: ProfitView; answer: Answer }) {
  const t = useTranslations("erpWork.profit")
  const word = useMonthWords(answer.today)
  const { operation, month } = view, names = { month: word(month, "name", true), whom: word(month, "whom"), whomFirst: word(month, "whom", true) }
  if (!operation) return null
  const page = `/accounting/month?${new URLSearchParams({ month, [ORGANIZATION_PARAM]: view.legalEntityId })}`, going = month === answer.today.slice(0, 7)
  if (operation.state === "done") return (
    <section className={cn(BLOCK, "flex flex-wrap items-center gap-3.5 bg-emerald-600/8")} data-testid="profit-standing" data-state="done">
      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-5" aria-hidden /></span>
      <span className="min-w-0 flex-1 basis-40"><b className="block font-bold leading-snug">{t("standing.done")}</b><span className="block text-sm leading-snug text-muted-foreground">{t("standing.doneText", names)}</span></span>
      <Link href={entriesAddress(operation.documentId)} className={cn("inline-flex min-h-11 items-center font-semibold underline underline-offset-4", GO)} data-testid="profit-entries">{t("standing.entries")}</Link>
    </section>
  )
  const again = operation.state === "repeat"
  return (
    <section className={cn(BLOCK, again && "bg-primary/8")} data-testid="profit-standing" data-state={operation.state}>
      <b className="block text-lg font-bold leading-snug">{t(again ? "standing.again" : going ? "standing.going" : "standing.open", names)}</b>
      <p className="mt-1 leading-snug text-muted-foreground">{t(again ? "standing.againText" : "standing.openText", names)}</p>
      {!going && (answer.mayWrite ? <Button asChild className="mt-3.5 min-h-12 w-full text-base font-semibold"><Link href={page} data-testid="profit-close">{t(again ? "standing.closeAgain" : "standing.close", names)}</Link></Button> : <p className="mt-2 text-sm text-muted-foreground">{t("begin.chief")}</p>)}
    </section>
  )
}

/** A field of a sum; what is no number is said under it. */
function Money({ label, text, value, onChange, wrong, testId }: { label: string; text?: string; value: string; onChange: (value: string) => void; wrong: boolean; testId: string }) {
  const t = useTranslations("erpWork.profit")
  return (
    <label className="block min-w-0"><span className="mb-1 block font-semibold leading-snug">{label}</span>
      <Input value={value} inputMode="decimal" placeholder="0,00" onChange={(event) => onChange(event.target.value)} aria-invalid={wrong} className="h-12 rounded-xl text-lg tabular-nums" data-testid={testId} />
      {wrong ? <FieldProblem text={t("problems.sum")} testId={`problem-${testId}`} /> : text && <span className="mt-1 block text-sm leading-snug text-muted-foreground">{text}</span>}
    </label>
  )
}
/** An empty field is nothing; null — no number, more kopecks than there are, or less than nothing where it may not be. */
function sumIn(text: string, minus = false): string | null {
  const tidy = text.trim().replace(/^[−–]/, "-")
  if (!tidy) return "0"
  const number = readNumber(tidy.replace(/^-/, ""))
  return number === null || !/^\d{1,12}(\.\d{1,2})?$/.test(number) || (tidy.startsWith("-") && !minus) ? null : `${tidy.startsWith("-") ? "-" : ""}${number}`
}
const rateIn = (text: string): string | null => { const number = readNumber(text.replace("%", "")); return number !== null && /^\d{1,3}(\.\d{1,2})?$/.test(number) && Number(number) <= 100 ? number : null }
const shortRate = (rate: string) => figure(rate).replace(/,?0+$/, "") || "0"

function useSaying(onWritten: () => Promise<void>) {
  const problemText = useErpProblem()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const say = async (body: object): Promise<boolean> => {
    setBusy(true)
    setFailed("")
    try { await erpRequest("/profit", { method: "POST", body }); await onWritten(); return true } catch (error) { setFailed(problemText(error)); return false } finally { setBusy(false) }
  }
  return { busy, failed, say }
}

/** The tax from January, line by line, and what is left of it to pay. */
function Tax({ view, answer, onWritten }: { view: ProfitView; answer: Answer; onWritten: () => Promise<void> }) {
  const t = useTranslations("erpWork.profit")
  const word = useMonthWords(answer.today)
  const { busy, failed, say } = useSaying(onWritten)
  const [open, setOpen] = useState(false), [tried, setTried] = useState(false)
  const start = (sum: string) => (nothing(sum) ? "" : figure(sum))
  const [notDeducted, setNotDeducted] = useState(start(view.note.notDeducted)), [losses, setLosses] = useState(start(view.note.losses))
  const tax = view.tax!, { of } = tax, sums = { notDeducted: sumIn(notDeducted), losses: sumIn(losses) }
  const lines = ([["profit", of.profit, ""], ["earlier", of.earlier, "+ "], ["notDeducted", of.notDeducted, "+ "], ["losses", of.losses, "− "]] as const).filter(([key, sum]) => key === "profit" || !nothing(sum))
  const pay = `${paymentPage("bank_out")}?${new URLSearchParams({ operation: "tax", against: PROFIT_TAX_ACCOUNT, sum: tax.left, organization: view.legalEntityId })}`
  return (
    <section className={BLOCK} data-testid="profit-tax">
      <div className="flex items-center gap-3.5"><Picture name="tax" from="accounting" /><div className="min-w-0"><h2 className="text-lg font-bold leading-tight">{t("tax.title")}</h2><p className="text-sm leading-snug text-muted-foreground" data-testid="profit-tax-says">{t(nothing(of.tax) ? "tax.none" : below(tax.month) ? "tax.back" : "tax.ofMonth", { month: word(view.month, "whom"), name: word(view.month, "name", true), sum: whole(tax.month.replace("-", "")) })}</p></div></div>
      <dl className="mt-3 divide-y tabular-nums">
        {lines.map(([key, sum, sign]) => <div key={key} className="flex items-baseline justify-between gap-4 py-2" data-testid={`tax-${key}`}><dt className="min-w-0 leading-snug">{t(`tax.${key}`)}</dt><dd className="whitespace-nowrap font-semibold">{sign}{manat(sum)}</dd></div>)}
        <div className="flex items-baseline justify-between gap-4 py-2" data-testid="tax-year"><dt className="min-w-0 font-bold leading-snug">{below(of.base) || nothing(of.base) ? t("tax.yearNone") : t("tax.year", { rate: shortRate(of.rate), base: whole(of.base) })}</dt><dd className="whitespace-nowrap text-lg font-extrabold">{manat(of.tax)}</dd></div>
      </dl>
      {answer.mayWrite && !open && <button type="button" onClick={() => setOpen(true)} className={cn("mt-1 min-h-11 text-left font-semibold underline underline-offset-4", GO)} data-testid="tax-change">{t("tax.change")}</button>}
      {open && (
        <div className="mt-2 space-y-3.5 rounded-2xl bg-muted/60 p-4" data-testid="tax-note">
          <b className="block font-bold leading-snug">{t("note.title", { month: word(view.month, "whom"), name: word(view.month, "name", true) })}</b>
          <Money label={t("note.notDeducted")} text={t("note.notDeductedText")} value={notDeducted} onChange={setNotDeducted} wrong={tried && sums.notDeducted === null} testId="note-notDeducted" />
          <Money label={t("note.losses")} text={t("note.lossesText")} value={losses} onChange={setLosses} wrong={tried && sums.losses === null} testId="note-losses" />
          {failed && <p className={cn("text-sm font-semibold", BAD)} role="alert">{failed}</p>}
          <div className="flex flex-wrap gap-2.5"><Button className="min-h-11 grow text-base font-semibold" disabled={busy} data-testid="note-save" onClick={() => { setTried(true); if (sums.notDeducted !== null && sums.losses !== null) void say({ action: "note", legalEntityId: view.legalEntityId, month: view.month, ...sums }) }}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("note.save")}</Button><Button variant="outline" className="min-h-11" onClick={() => setOpen(false)}>{t("note.cancel")}</Button></div>
        </div>
      )}
      {/* What stands on the account of the tax today: only closed months have put anything there. */}
      {!nothing(tax.left) && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl bg-muted/60 px-4 py-3" data-testid="tax-left">
          <span className="min-w-0 flex-1 basis-40"><span className="block text-sm text-muted-foreground">{t(below(tax.left) ? "tax.over" : "tax.left")}</span><b className="block whitespace-nowrap text-2xl font-extrabold tabular-nums">{manat(tax.left.replace("-", ""))}</b>{!nothing(tax.paid) && <span className="mt-0.5 block text-sm text-muted-foreground" data-testid="tax-paid">{t("tax.paid", { counted: whole(tax.counted), paid: whole(tax.paid) })}</span>}</span>
          {!below(tax.left) && answer.mayPay && <Button asChild variant="outline" className="min-h-11 bg-card px-5 max-sm:w-full"><Link href={pay} data-testid="tax-pay">{t("tax.pay")}</Link></Button>}
        </div>
      )}
      {nothing(tax.left) && !nothing(tax.counted) && <p className={cn("mt-3 inline-flex items-center gap-1.5 font-semibold", GOOD)} data-testid="tax-settled"><Check className="size-4" aria-hidden />{t("tax.settled")}</p>}
    </section>
  )
}

function YearEnd({ view }: { view: ProfitView }) {
  const t = useTranslations("erpWork.profit")
  return (
    <section className={cn(BLOCK, "flex items-start gap-3.5")} data-testid="profit-year-end">
      <Picture name="reversal" /><span className="min-w-0"><b className="block text-lg font-bold leading-tight">{t("yearEnd.title")}</b><span className="mt-0.5 block leading-snug text-muted-foreground">{t(view.operation?.state === "done" ? "yearEnd.done" : "yearEnd.text", { account: view.settings!.retained, year: view.month.slice(0, 4), next: Number(view.month.slice(0, 4)) + 1 })}</span></span>
    </section>
  )
}

/** The rate of the year and the account of December: shut until they are asked for. */
function Settings({ view, now, onWritten }: { view: ProfitView; now: string; onWritten: () => Promise<void> }) {
  const t = useTranslations("erpWork.profit")
  const word = useMonthWords(now)
  const { busy, failed, say } = useSaying(onWritten)
  const [open, setOpen] = useState(false), [tried, setTried] = useState(false)
  const [rate, setRate] = useState(shortRate(view.usualRate)), [retained, setRetained] = useState<RetainedAccount>(view.settings!.retained)
  const read = rateIn(rate), counted = view.operation !== null
  return (
    <section className={BLOCK} data-testid="profit-settings">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="settings-open"><span className="min-w-0"><b className="block font-bold leading-snug">{t("settings.title")}</b><span className="block text-sm text-muted-foreground">{t("settings.says", { from: word(view.settings!.from, "from"), rate: shortRate(view.usualRate) })}</span></span><ChevronDown className={cn("size-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden /></button>
      {open && (
        <div className="mt-3.5 space-y-3.5">
          {counted && <>
            <label className="block"><span className="mb-1 block font-semibold">{t("settings.rate", { year: view.month.slice(0, 4) })}</span><Input value={rate} inputMode="decimal" onChange={(event) => setRate(event.target.value)} className="h-12 w-32 rounded-xl text-lg tabular-nums" data-testid="settings-rate" />{tried && read === null && <FieldProblem text={t("problems.rate")} testId="problem-rate" />}</label>
            <label className="block"><span className="mb-1 block font-semibold">{t("settings.retained")}</span>
              <select value={retained} onChange={(event) => setRetained(event.target.value as RetainedAccount)} className="h-12 w-full rounded-xl border bg-card px-3" data-testid="settings-retained">{RETAINED_ACCOUNTS.map((one) => <option key={one} value={one}>{one} · {t(`settings.accounts.${one}`)}</option>)}</select></label>
            <Button className="min-h-11 w-full text-base font-semibold" disabled={busy} data-testid="settings-save" onClick={() => { setTried(true); if (read) void say({ action: "change", legalEntityId: view.legalEntityId, month: view.month, rate: read, retained }) }}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("settings.save")}</Button>
          </>}
          {failed && <p className={cn("text-sm font-semibold", BAD)} role="alert" data-testid="settings-failed">{failed}</p>}
          <button type="button" disabled={busy} onClick={() => void say({ action: "stop", legalEntityId: view.legalEntityId })} className={cn("min-h-11 text-left font-semibold underline underline-offset-4", GO)} data-testid="settings-stop">{t("settings.stop")}</button>
        </div>
      )}
    </section>
  )
}

/** «Считать налог на прибыль»: from which month, by what rate; a year begun in another program says what it had there. */
function Begin({ view, answer, onWritten }: { view: ProfitView; answer: Answer; onWritten: () => Promise<void> }) {
  const t = useTranslations("erpWork.profit")
  const word = useMonthWords(answer.today)
  const { busy, failed, say } = useSaying(onWritten)
  const [from, setFrom] = useState(view.mayBeginFrom[0] ?? ""), [rate, setRate] = useState(shortRate(view.usualRate)), [tried, setTried] = useState(false)
  const [earlierProfit, setEarlierProfit] = useState(""), [earlierTax, setEarlierTax] = useState("")
  const partly = Boolean(from && view.begins && view.begins > `${from.slice(0, 4)}-01`), read = rateIn(rate), sums = { earlierProfit: sumIn(earlierProfit, true), earlierTax: sumIn(earlierTax) }
  return (
    <section className={BLOCK} data-testid="profit-begin">
      <div className="flex items-start gap-3.5"><Picture name="tax" from="accounting" /><div className="min-w-0"><h2 className="text-lg font-bold leading-tight">{t("begin.title")}</h2><p className="mt-1 leading-snug text-muted-foreground">{t("begin.text")}</p></div></div>
      {!answer.mayWrite ? <p className="mt-3 rounded-xl bg-muted/60 px-4 py-3" data-testid="begin-chief">{t("begin.chief")}</p> : !view.mayBeginFrom.length ? <p className="mt-3 rounded-xl bg-primary/10 px-4 py-3" data-testid="begin-closed">{t("begin.closed")}</p> : (
        <div className="mt-4 space-y-3.5">
          <div className="flex flex-wrap gap-3.5">
            <label className="block min-w-0 grow basis-44"><span className="mb-1 block font-semibold">{t("begin.from")}</span><select value={from} onChange={(event) => setFrom(event.target.value)} className="h-12 w-full rounded-xl border bg-card px-3 text-base" data-testid="begin-from">{view.mayBeginFrom.map((one) => <option key={one} value={one}>{word(one, "name", true)}</option>)}</select></label>
            <label className="block"><span className="mb-1 block font-semibold">{t("begin.rate")}</span><Input value={rate} inputMode="decimal" onChange={(event) => setRate(event.target.value)} className="h-12 w-28 rounded-xl text-lg tabular-nums" data-testid="begin-rate" /></label>
          </div>
          {tried && read === null && <FieldProblem text={t("problems.rate")} testId="problem-rate" />}
          {partly && (
            <div className="space-y-3.5 rounded-2xl bg-muted/60 p-4" data-testid="begin-earlier">
              <div><b className="block font-bold leading-snug">{t("begin.earlier")}</b><p className="mt-0.5 text-sm leading-snug text-muted-foreground">{t("begin.earlierText", { from: word(view.begins!, "from"), into: word(view.begins!, "into") })}</p></div>
              <Money label={t("begin.earlierProfit")} value={earlierProfit} onChange={setEarlierProfit} wrong={tried && sums.earlierProfit === null} testId="begin-earlierProfit" />
              <Money label={t("begin.earlierTax")} value={earlierTax} onChange={setEarlierTax} wrong={tried && sums.earlierTax === null} testId="begin-earlierTax" />
            </div>
          )}
          {failed && <p className={cn("text-sm font-semibold", BAD)} role="alert" data-testid="begin-failed">{failed}</p>}
          <Button className="min-h-12 w-full text-base font-semibold" disabled={busy} data-testid="begin-go" onClick={() => {
            setTried(true)
            if (read && (!partly || (sums.earlierProfit !== null && sums.earlierTax !== null))) void say({ action: "begin", legalEntityId: view.legalEntityId, month: from, rate: read, retained: RETAINED_ACCOUNTS[0], ...(partly ? sums : {}) })
          }}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("begin.go")}</Button>
        </div>
      )}
    </section>
  )
}

/** Nothing is sold and nothing spent yet: what the page will say, on sums anybody can count in the head. */
const SAMPLE: Ladder = { sold: "8000.00", cost: "5000.00", markup: "3000.00", selling: "0.00", office: "1000.00", otherIn: "0.00", otherOut: "0.00", profit: "2000.00" }
function Example() {
  const t = useTranslations("erpWork.profit")
  return (
    <section className={BLOCK} data-testid="profit-example">
      <h2 className="text-xl font-extrabold leading-snug">{t("nothing.title")}</h2><p className="mt-1 max-w-prose text-muted-foreground">{t("nothing.text")}</p>
      <div className="mt-4 rounded-2xl bg-[#fdf1e7] p-4 dark:bg-orange-950/30 md:p-5"><b className="font-bold">{t("nothing.example")}</b><LadderRows ladder={SAMPLE} tax="400.00" parts={[]} /></div>
    </section>
  )
}
