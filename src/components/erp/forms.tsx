"use client"

/**
 * «Balans və mənfəət» (ERP card 047o; rules D-16.1–D-16.8; the owner's pictures docs/mockups/erp-balance): what the company has and whose it is, what a year has earned — in
 * plain words, as the official form, as the printed sheet — and what is still to be done before the report is given to anybody.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { useSearchParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import Link from "next/link"
import { ArrowLeft, Check, ChevronRight, Loader2 } from "lucide-react"
import { usePlainAccount } from "@/components/erp/document-entries"
import { FormEdits, FormSteps, useSaying } from "@/components/erp/forms-steps"
import { OrganizationSelect } from "@/components/erp/ledger-parts"
import { ledgerAddress, REPORTS_PAGE } from "@/components/erp/ledger-state"
import { MonthField } from "@/components/erp/month-field"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { BLOCK, LookSwitch, Picture, Pill, Segments, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { formatDate } from "@/lib/format-date"
import { balanceRows, balanceTotals, isEmptyRow, natureRows, nothing, profitByNatureRows, profitRows, unevenBy, type FormRow, type FormsView, type LinePart, REFUND_LINE } from "@/lib/erp/forms"
import { dayAz, formColumn, formLocale, formTitle, lineName, paperFigure, PAPER } from "@/lib/erp/form-words"
import { NO_SETTINGS } from "@/lib/erp/ledger-reports"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"

export interface FormsAnswer { today: string; organizations: { id: string; name: string }[]; mayWrite: boolean; view: FormsView | null }
export const FORMS_PAGE = `${REPORTS_PAGE}/forms`
type Report = "balance" | "profit"
type Shown = Report | "paper"
const whole = (sum: string) => manat(sum).replace(/\s/g, "\u00a0")
const GOOD = "text-emerald-700 dark:text-emerald-300", BAD = "text-red-700 dark:text-red-300"
const minus = (a: string, b: string) => (Number(a) - Number(b)).toFixed(2)

export function FormsPage() {
  const t = useTranslations("erpWork.forms")
  const guide = useScreenGuide("forms")
  const problemText = useErpProblem()
  const query = useSearchParams()
  const [asked, setAsked] = useState({ month: query?.get("month") ?? "", organization: query?.get(ORGANIZATION_PARAM) ?? "" })
  const [byNature, setByNature] = useState(false)
  const [report, setReport] = useState<Report>(query?.get("report") === "profit" ? "profit" : "balance"), [paper, setPaper] = useState(false)
  const [look, setLook] = useLook()
  const [answer, setAnswer] = useState<FormsAnswer | null>(null), [failed, setFailed] = useState("")
  const words = new URLSearchParams({ ...(asked.organization ? { [ORGANIZATION_PARAM]: asked.organization } : {}), ...(asked.month ? { month: asked.month } : {}) }).toString()
  const read = useCallback(() => erpRequest<FormsAnswer>(`/reports/forms${words ? `?${words}` : ""}`), [words])
  useEffect(() => {
    let live = true
    read().then((next) => { if (live) { setAnswer(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [problemText, read])
  const again = async () => { setAnswer(await read()); setFailed("") }
  const go = (patch: Partial<typeof asked>, next: Report = report) => {
    const to = { ...asked, ...patch }
    setAsked(to); setReport(next)
    window.history.replaceState(null, "", `${FORMS_PAGE}?${new URLSearchParams({ report: next, ...(to.organization ? { [ORGANIZATION_PARAM]: to.organization } : {}), ...(to.month ? { month: to.month } : {}) })}`)
  }
  const view = answer?.view ?? null, shown: Shown = paper ? "paper" : report
  // Until every step is done the sheet is not the main thing to press.
  const ready = view?.steps.length === 0
  const files = view && new URLSearchParams({ [ORGANIZATION_PARAM]: view.legalEntityId, month: view.month }).toString()
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="forms-page">
      <Link href={REPORTS_PAGE} className={cn(GO, "inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline")}><ArrowLeft className="size-4" aria-hidden /> {t("back")}</Link>
      <section className={cn(BLOCK, "space-y-4")}>
        <div className="flex flex-wrap items-center gap-4">
          <Picture name={report === "balance" ? "cost" : "profit"} from={report === "balance" ? "warehouse" : "accounting"} size="lg" />
          <div className="min-w-0 flex-1 basis-64"><Title view={view} report={report} /><GuideButton guide={guide} /></div>
          {files && view?.begins && (
            <span className="flex flex-wrap gap-2.5">
              <Button asChild variant={ready ? "default" : "outline"} className="min-h-11 text-base font-semibold"><a href={`/api/v1/accounting/reports/forms/paper?${files}&form=${report}${report === "profit" && byNature ? "&by=nature" : ""}`} target="_blank" rel="noopener" data-testid="forms-pdf">{t("pdf")}</a></Button>
              <Button asChild variant="outline" className="min-h-11 text-base font-semibold"><a href={`/api/v1/accounting/reports/forms/export?${files}`} data-testid="forms-excel">{t("excel")}</a></Button>
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <Segments label={t("which")} testId="forms-report" value={shown} onPick={(key) => { setPaper(key === "paper"); if (key !== "paper") go({}, key) }} options={[{ key: "balance", name: t("tabs.balance") }, { key: "profit", name: t("tabs.profit") }, { key: "paper", name: t("tabs.paper") }]} />
          {!paper && look && <LookSwitch look={look} onChange={setLook} />}
          {view && <span className="inline-flex flex-wrap items-center gap-2 text-sm font-medium">{t("until")} <MonthField value={view.month} label={t("until")} testId="forms-month" onChange={(month) => go({ month: month > answer!.today.slice(0, 7) ? answer!.today.slice(0, 7) : month })} /></span>}
          {answer && view && <OrganizationSelect organizations={answer.organizations} value={view.legalEntityId} onPick={(organization) => go({ organization })} every={false} />}
        </div>
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="forms-failed">{failed}</p>}
      {!answer ? !failed && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("name")} /></div>
        : !view?.begins ? <p className={cn(BLOCK, "py-8 text-center text-muted-foreground")} data-testid="forms-empty">{t("empty")}</p>
          : (
            <>
              {view.steps.length > 0 && <FormSteps key={`${view.legalEntityId}|${view.month}`} view={view} mayWrite={answer.mayWrite} onWritten={again} />}
              {report === "profit" && (paper || look === "sheet") && (
                <Segments label={t("by.label")} testId="forms-by" value={byNature ? "nature" : "function"} onPick={(key) => setByNature(key === "nature")} options={[{ key: "function", name: t("by.function") }, { key: "nature", name: t("by.nature") }]} />
              )}
              {byNature && report === "profit" && (paper || look === "sheet") && !view.nature.now && <p className="leading-snug text-muted-foreground" data-testid="nature-unknown">{t("by.unknown")}</p>}
              {paper ? <Paper view={view} report={report} byNature={byNature} onPick={(next) => go({}, next)} /> : look === "sheet" ? <Sheet key={report} view={view} report={report} byNature={byNature} /> : report === "balance" ? <PlainBalance view={view} mayWrite={answer.mayWrite} onWritten={again} /> : <PlainProfit view={view} />}
              {view.month.endsWith("-12") && <p className="max-w-3xl text-sm leading-snug text-muted-foreground" data-testid="forms-set">{t("set")}</p>}
              {answer.mayWrite && <FormEdits key={`edit|${view.legalEntityId}|${view.month}`} view={view} onWritten={again} />}
            </>
          )}
    </div>
  )
}

/** What is the company's own is what it has less what it owes, also while the capital has no name yet. */
function Title({ view, report }: { view: FormsView | null; report: Report }) {
  const t = useTranslations("erpWork.forms")
  const locale = useLocale()
  const has = view?.begins ? view : null
  const totals = has && balanceTotals(has.balance.now!), own = totals && minus(totals.assets, totals.debts), net = has && profitRows(has.profit).find((row) => row.key === "net")!.now!
  const says = !has ? t("name") : report === "balance" ? t(Number(own) < 0 ? "title.short" : "title.balance", { all: whole(totals!.assets), own: whole(own!.replace("-", "")) })
    : t(Number(net) < 0 ? "title.loss" : "title.profit", { sum: whole(net!.replace("-", "")), year: has.month.slice(0, 4), full: has.month.endsWith("-12") ? "yes" : "no" })
  return (
    <>
      <h1 className="text-balance text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="forms-title">{says}</h1>
      <p className="text-muted-foreground" data-testid="forms-of">{has ? `${has.head.name} · ${formatDate(`${has.day}T00:00:00Z`, locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}` : t("text")}</p>
    </>
  )
}

/** Where an account of a line is opened: «Из чего состоит один счёт?». */
const accountPage = (view: FormsView, account: string, from: string) => ledgerAddress("account", { from, to: view.day, organization: view.legalEntityId, settings: { ...NO_SETTINGS, account } })

function Parts({ parts, view, from, id }: { parts: readonly LinePart[]; view: FormsView; from: string; id: string }) {
  const t = useTranslations("erpWork.forms")
  const plain = usePlainAccount()
  return (
    <ul className="mb-3 divide-y rounded-2xl bg-muted/50 px-4" data-testid={`parts-${id}`}>
      {parts.map((part) => {
        const inside = <><span className="min-w-0 break-words leading-snug">{part.account === "result" ? t("result", { year: view.month.slice(0, 4) }) : plain(part.account, part.name)}{part.account !== "result" && <span className="text-sm text-muted-foreground"> · {part.account}</span>}</span><b className="whitespace-nowrap tabular-nums">{figure(part.sum)}</b></>
        const look = "flex min-h-11 items-center justify-between gap-4 py-2"
        return <li key={part.account}>{part.account === "result" ? <span className={look}>{inside}</span> : <Link href={accountPage(view, part.account, from)} className={cn(look, "hover:underline")}>{inside}</Link>}</li>
      })}
    </ul>
  )
}

/** Suppliers who were paid above what was due: a person says of each whether it is an advance or is asked back (rule D-16.1). */
function PrepaidList({ view, line, mayWrite, onWritten }: { view: FormsView; line: string; mayWrite: boolean; onWritten: () => Promise<void> }) {
  const t = useTranslations("erpWork.forms.prepaid")
  const { busy, failed, say } = useSaying(onWritten)
  const held = view.prepaid.filter((one) => (one.refund ? line === REFUND_LINE : line === "24"))
  if (!held.length) return null
  return (
    <div className="mb-3 rounded-2xl border px-4 py-3.5" data-testid={`prepaid-${line}`}>
      <h3 className="font-bold leading-snug">{t("title")}</h3>
      <p className="mt-1 max-w-prose text-sm leading-snug text-muted-foreground">{t("text")}</p>
      {failed && <p className="mt-2 font-semibold text-destructive" role="alert">{failed}</p>}
      <ul className="mt-2 divide-y">{held.map((one) => (
        <li key={`${one.counterpartyId}|${one.contractId}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5" data-testid="prepaid-row">
          <span className="min-w-0 flex-1 basis-40"><b className="block break-words font-semibold leading-snug">{one.name}</b><span className="block break-words text-sm text-muted-foreground">{one.contract || t("noContract")}</span></span>
          <b className="whitespace-nowrap tabular-nums">{figure(one.sum)}</b>
          <span className="flex gap-1.5">{([false, true] as const).map((back) => (
            <Pill key={String(back)} on={one.refund === back} onPress={() => { if (mayWrite && !busy && one.refund !== back) void say({ action: "refund", legalEntityId: view.legalEntityId, month: view.month, counterpartyId: one.counterpartyId, contractId: one.contractId, back }) }} testId={back ? "prepaid-refund" : "prepaid-advance"}>{t(back ? "refund" : "advance")}</Pill>
          ))}</span>
        </li>
      ))}</ul>
    </div>
  )
}

const COLOURS: Record<string, string> = {
  "20": "#b4531a", "11": "#7a4522", "22": "#e0a868", "21": "#d98a4b", "24": "#f0c9a2", "34": "#55b57f", "30": "#23824d", "33": "#8fcfa9", "53": "#ea580c", "52": "#f58a4b", "54": "#fbbd92", "50": "#c2410c", "40": "#9a3412",
}
const colourOf = (line: string) => COLOURS[line] ?? (line < "30" ? "#a8927f" : line < "40" ? "#7fb596" : "#d6865c")

function PlainBalance({ view, mayWrite, onWritten }: { view: FormsView; mayWrite: boolean; onWritten: () => Promise<void> }) {
  const t = useTranslations("erpWork.forms")
  const locale = formLocale(useLocale())
  const now = view.balance.now!, before = view.balance.before
  const [open, setOpen] = useState<string | null>(null)
  // What the company had on the first day is its own before anybody says how much of it the founders put in: every sum here counts it.
  const unnamed = view.capital?.sum ?? "0", withUnnamed = (sum: string) => (Number(sum) + Number(unnamed)).toFixed(2)
  const totals = balanceTotals(now), even = nothing(unevenBy(now))
  const lines = Object.keys(now).filter((line) => !nothing(now[line]) || (before && !nothing(before[line] ?? null))).sort((a, b) => Number(now[b]) - Number(now[a]))
  const sides = { have: lines.filter((line) => line < "30"), own: lines.filter((line) => line >= "30" && line < "40"), owe: lines.filter((line) => line >= "40") }
  const name = (line: string) => (t.has(`lines.${line}`) ? t(`lines.${line}` as "lines.20") : lineName(line, locale))
  // A bar holds only what is above nothing: a loss, or an account overdrawn, is told by its number.
  const bar = (of: readonly string[], label: string, sum: string, id: string, more = 0) => {
    const above = of.filter((line) => Number(now[line]) > 0), all = above.reduce((every, line) => every + Number(now[line]), more) || 1
    return (
      <div data-testid={id}>
        <div className="mb-1.5 flex justify-between gap-3 font-bold"><span>{label}</span><span className="whitespace-nowrap tabular-nums">{manat(sum)}</span></div>
        <div className="flex h-9 gap-0.5 overflow-hidden rounded-xl" aria-hidden>{more > 0 && <span title={t("unnamed")} style={{ width: `${(more / all) * 100}%`, background: "#a9d8ba" }} />}{above.map((line) => <span key={line} title={name(line)} style={{ width: `${(Number(now[line]) / all) * 100}%`, background: colourOf(line) }} />)}</div>
      </div>
    )
  }
  const rows = (of: readonly string[], owed = false) => (
    <div className="divide-y">
      {of.map((line) => {
        const change = before ? minus(now[line], before[line] ?? "0") : null, opens = (view.parts.balance[line]?.length ?? 0) > 0
        // Only of suppliers and of taxes is more certainly worse: an advance of a customer is a sale to come.
        const tone = owed && change && /^5[0-3]|^4/.test(line) && Number(change) !== 0 ? (Number(change) > 0 ? BAD : GOOD) : ""
        const inside = (
          <>
            <span className="size-3.5 shrink-0 rounded" style={{ background: colourOf(line) }} aria-hidden />
            <span className="min-w-0 flex-1"><b className="block break-words font-bold leading-snug">{name(line)}</b>{change !== null && <span className="block text-sm text-muted-foreground">{Number(change) === 0 ? t("same") : <>{t("yearAgo", { sum: figure(before![line] ?? "0") })} · <span className={cn("whitespace-nowrap font-semibold", tone)}>{Number(change) > 0 ? "+" : ""}{figure(change)}</span></>}</span>}</span>
            <b className="whitespace-nowrap text-lg font-extrabold tabular-nums">{figure(now[line])}</b>
          </>
        )
        return (
          <div key={line} data-testid={`line-${line}`}>
            {opens ? <button type="button" aria-expanded={open === line} onClick={() => setOpen(open === line ? null : line)} className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-3 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{inside}<ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open === line && "rotate-90")} aria-hidden /></button> : <div className="flex items-center gap-3 py-3 pr-7">{inside}</div>}
            {open === line && <PrepaidList key={view.prepaid.map((one) => Number(one.refund)).join("")} view={view} line={line} mayWrite={mayWrite} onWritten={onWritten} />}
            {open === line && <Parts parts={view.parts.balance[line]} view={view} from={`${view.month.slice(0, 4)}-01-01`} id={line} />}
          </div>
        )
      })}
      {of.length === 0 && <p className="py-3 text-muted-foreground">{t("none")}</p>}
    </div>
  )
  const card = (key: "have" | "own" | "owe", sum: string) => (
    <section className={BLOCK} data-testid={`side-${key}`}><div className="mb-1.5 flex items-baseline justify-between gap-3"><h2 className="text-xl font-extrabold leading-snug">{t(`sides.${key}`)}</h2><b className="whitespace-nowrap text-xl font-extrabold tabular-nums">{manat(sum)}</b></div>{(key !== "own" || !view.capital || sides.own.length > 0) && rows(sides[key], key === "owe")}{key === "own" && view.capital && <p className={cn("flex items-center gap-3 py-3 pr-7", sides.own.length > 0 && "border-t")} data-testid="own-unnamed"><span className="size-3.5 shrink-0 rounded" style={{ background: "#a9d8ba" }} aria-hidden /><span className="min-w-0 flex-1 break-words font-bold leading-snug">{t("unnamed")}</span><b className="whitespace-nowrap text-lg font-extrabold tabular-nums">{figure(view.capital.sum)}</b></p>}</section>
  )
  return (
    <>
      <section className={cn(BLOCK, "space-y-3.5")}>{bar(sides.have, t("sides.have"), totals.assets, "bar-have")}{bar([...sides.own, ...sides.owe], t("sides.whose"), withUnnamed(totals.sources), "bar-whose", Math.max(0, Number(unnamed)))}</section>
      <div className="grid gap-4 @[52rem]:grid-cols-2">
        {card("have", totals.assets)}
        <div className="grid gap-4 @[52rem]:grid-rows-[auto_1fr]">{card("own", withUnnamed(totals.own))}{card("owe", totals.debts)}</div>
      </div>
      {even && <p className="flex items-center gap-3 rounded-2xl bg-emerald-600/10 px-4 py-3.5 font-bold leading-snug text-emerald-800 dark:text-emerald-300" data-testid="forms-even"><Check className="size-5 shrink-0" aria-hidden />{t("even")}</p>}
    </>
  )
}

const LADDER = ["60", "70", "gross", "61", "71", "72", "73", "62", "operating", "63", "64", "81", "beforeTax", "90", "net"] as const
function PlainProfit({ view }: { view: FormsView }) {
  const t = useTranslations("erpWork.forms")
  const [open, setOpen] = useState<string | null>(null)
  const all = new Map(profitRows(view.profit).map((row) => [row.key, row])), year = view.month.slice(0, 4), known = view.profit.before !== null
  const said = LADDER.map((key) => all.get(key)!).filter((row) => row.kind !== "line" || row.key === "60" || row.key === "70" || !isEmptyRow(row))
  // «Before the tax» says again what stands right above it when nothing came between.
  const rows = said.filter((row, index) => row.kind !== "total" || said[index - 1].kind !== "total")
  const runs = rows.reduce<{ from: number; to: number }[]>((done, row) => { const stood = done.at(-1)?.to ?? 0, sum = Number(row.now); return [...done, row.kind === "line" ? { from: stood, to: stood + sum } : { from: 0, to: sum }] }, [])
  const ends = runs.flatMap((one) => [one.from, one.to]), low = Math.min(0, ...ends), span = Math.max(0, ...ends) - low || 1
  const sold = Number(all.get("60")!.now), of = (key: string) => String(Math.round((Number(all.get(key)!.now) / sold) * 100)).replace("-", "−"), more = known ? minus(all.get("60")!.now!, all.get("60")!.before!) : null
  const told = (row: FormRow, sum: string | null) => (sum === null ? "—" : row.kind === "line" && row.key !== "60" && Number(sum) > 0 ? `+${figure(sum)}` : figure(sum))
  const tiles = sold > 0 ? [...(more !== null && Number(more) !== 0 ? [{ id: "more", sum: `${Number(more) > 0 ? "+" : ""}${whole(more)}`, text: t(Number(more) > 0 ? "tiles.more" : "tiles.fewer"), tone: Number(more) > 0 ? GOOD : BAD }] : []), { id: "goods", sum: `${of("gross")} ₼`, text: t("tiles.goods"), tone: "" }, { id: "left", sum: `${of("net")} ₼`, text: t("tiles.left"), tone: "" }] : []
  return (
    <>
      {tiles.length > 0 && <div className={cn("grid gap-4", tiles.length === 3 ? "@[44rem]:grid-cols-3" : "@[44rem]:grid-cols-2")}>{tiles.map((one) => <section key={one.id} className={BLOCK} data-testid={`tile-${one.id}`}><b className={cn("block whitespace-nowrap text-2xl font-extrabold tabular-nums", one.tone)}>{one.sum}</b><span className="leading-snug text-muted-foreground">{one.text}</span></section>)}</div>}
      <section className={BLOCK} data-testid="profit-ladder">
        <div className="hidden grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_8.5rem_8.5rem] gap-4 pb-1.5 text-right text-sm font-semibold text-muted-foreground @[48rem]:grid"><span /><span /><span>{year}</span><span>{known ? Number(year) - 1 : ""}</span></div>
        <ul>
          {rows.map((row, index) => {
            const run = runs[index], total = row.kind !== "line", parts = view.parts.profit[row.key] ?? [], opens = parts.length > 0
            const inside = (
              <>
                <span className={cn("flex min-w-0 items-center gap-1.5 leading-snug", total && "font-extrabold")}>{t(`profit.${row.key}` as "profit.60")}{opens && <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open === row.key && "rotate-90")} aria-hidden />}</span>
                <span className="relative order-last col-span-full h-3 overflow-hidden rounded-full bg-muted/60 @[48rem]:order-none @[48rem]:col-auto @[48rem]:h-4" aria-hidden><span className="absolute inset-y-0 rounded-full" style={{ left: `${((Math.min(run.from, run.to) - low) / span) * 100}%`, width: `max(3px, ${(Math.abs(run.to - run.from) / span) * 100}%)`, background: run.to - run.from < 0 ? "#ea580c" : "#2ea160" }} /></span>
                <b className={cn("whitespace-nowrap text-right tabular-nums", total ? "text-lg font-extrabold" : "font-semibold", row.key === "net" && (Number(row.now) < 0 ? BAD : GOOD))}>{told(row, row.now)}</b>
                <span className="hidden whitespace-nowrap text-right tabular-nums text-muted-foreground @[48rem]:block">{known ? told(row, row.before) : ""}</span>
              </>
            )
            const look = "grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 py-2.5 text-left @[48rem]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_8.5rem_8.5rem]"
            return (
              <li key={row.key} className={cn("border-t", total && "-mx-3 my-1 rounded-xl border-0 bg-muted/60 px-3")} data-testid={`profit-${row.key}`}>
                {opens ? <button type="button" aria-expanded={open === row.key} onClick={() => setOpen(open === row.key ? null : row.key)} className={cn(look, "hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>{inside}</button> : <div className={look}>{inside}</div>}
                {open === row.key && <Parts parts={parts} view={view} from={`${year}-01-01`} id={row.key} />}
              </li>
            )
          })}
        </ul>
      </section>
    </>
  )
}

/** The rows of a form; on the screen a number opens its accounts, on the paper there is nothing to press. */
function FormTable({ rows, first, columns, view, report, all, onOpen, open }: { rows: readonly FormRow[]; first: string; columns: readonly [string, string]; view: FormsView; report: Report | "nature"; all: boolean; onOpen: (key: string) => void; open: string | null }) {
  const locale = formLocale(useLocale())
  const told = (row: FormRow, sum: string | null) => (sum === null ? "" : nothing(sum) ? "—" : report === "balance" || report === "nature" ? figure(sum) : paperFigure(sum))
  const cell = "border-b px-1 py-2.5 align-top @[40rem]:px-2.5", number = cn(cell, "w-[4.9rem] text-right text-xs tabular-nums @[40rem]:w-36 @[40rem]:text-[0.95rem]")
  return (
    <table className="w-full table-fixed border-collapse text-sm leading-snug @[40rem]:text-[0.95rem]" data-testid={`table-${report}`}>
      <thead><tr className="text-sm text-muted-foreground"><th className={cn(cell, "w-7 text-left @[40rem]:w-20")}><span className="hidden @[40rem]:inline">{formColumn("code", locale)}</span></th><th className={cn(cell, "text-left")}>{first}</th>{columns.map((one, index) => <th key={index} className={number}>{one}</th>)}</tr></thead>
      <tbody>
        {rows.filter((row) => row.kind !== "head" && (all || !isEmptyRow(row))).map((row) => {
          const parts = report === "nature" ? undefined : view.parts[report][row.key], strong = row.kind !== "line"
          return [
            <tr key={row.key} data-testid={`row-${row.key}`} className={cn(strong && "font-bold", row.kind === "total" && "bg-muted/60", row.kind === "grand" && "bg-primary/10")}>
              <td className={cn(cell, "text-muted-foreground")}>{row.code}</td><td className={cn(cell, "break-words")} colSpan={row.kind === "group" ? 3 : 1}>{lineName(row.key, locale)}</td>
              {row.kind !== "group" && <><td className={number}>{parts?.length ? <button type="button" aria-expanded={open === row.key} onClick={() => onOpen(row.key)} className="underline decoration-muted-foreground/50 underline-offset-4 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{told(row, row.now)}</button> : told(row, row.now)}</td><td className={number}>{told(row, row.before)}</td></>}
            </tr>,
            open === row.key && parts?.length ? <tr key={`${row.key}-parts`}><td colSpan={4} className="pt-2"><Parts parts={parts} view={view} from={`${view.month.slice(0, 4)}-01-01`} id={row.key} /></td></tr> : null,
          ]
        })}
      </tbody>
    </table>
  )
}

function Sheet({ view, report, byNature }: { view: FormsView; report: Report; byNature: boolean }) {
  const t = useTranslations("erpWork.forms")
  const locale = formLocale(useLocale())
  const [all, setAll] = useState(false), [open, setOpen] = useState<string | null>(null)
  const year = Number(view.month.slice(0, 4)), press = (key: string) => setOpen(open === key ? null : key), short = view.day.split("-").reverse().join(".")
  const columns = report === "balance" ? [short, `31.12.${year - 1}`] as const : [String(year), String(year - 1)] as const
  const table = (rows: readonly FormRow[], of: Report | "nature") => <FormTable rows={rows} first={formColumn(of === "balance" ? "line" : "figure", locale)} columns={columns} view={view} report={of} all={all} onOpen={press} open={open} />
  return (
    <section className={cn(BLOCK, "space-y-4")} data-testid="forms-sheet">
      <div><h2 className="text-xl font-extrabold leading-snug">{formTitle(report, locale)}</h2><p className="text-sm text-muted-foreground">{t("unit")}</p></div>
      {table(report === "balance" ? balanceRows(view.balance) : byNature ? profitByNatureRows(view.profit, view.nature) : profitRows(view.profit), report)}
      {report === "profit" && !byNature && view.nature.now && <><h2 className="pt-3 text-lg font-extrabold leading-snug">{formTitle("nature", locale)}</h2>{table(natureRows(view.nature), "nature")}</>}
      <div className="flex flex-wrap items-center gap-3"><p className="min-w-0 flex-1 basis-60 text-sm text-muted-foreground">{t("press")}</p><Button variant="outline" className="min-h-11 font-semibold" onClick={() => setAll(!all)} data-testid="forms-all">{t(all ? "hideEmpty" : "showEmpty")}</Button></div>
    </section>
  )
}

/** The official sheet as it will be printed: Azerbaijani, every line, the signatures. */
function Paper({ view, report, byNature, onPick }: { view: FormsView; report: Report; byNature: boolean; onPick: (report: Report) => void }) {
  const t = useTranslations("erpWork.forms")
  const cell = "border border-black px-1 py-1 @[44rem]:px-1.5"
  const table = (rows: readonly FormRow[], first: string): ReactNode => (
    <table className="w-full table-fixed border-collapse">
      <thead><tr>{[formColumn("code", "az"), first, formColumn("note", "az"), formColumn("now", "az"), formColumn("before", "az")].map((one, index) => <th key={index} className={cn(cell, "align-middle", index === 1 ? "" : index === 0 || index === 2 ? "w-[11%]" : "w-[18%]")}>{one}</th>)}</tr></thead>
      <tbody>{rows.map((row) => { const heading = row.kind === "head" || row.kind === "group"; return <tr key={row.key} className={cn(row.kind !== "line" && "font-bold")}><td className={cn(cell, "text-center")}>{row.code}</td><td className={cn(cell, "break-words")}>{lineName(row.key, "az")}</td><td className={cell} /><td className={cn(cell, "text-right tabular-nums")}>{heading ? "" : paperFigure(row.now)}</td><td className={cn(cell, "text-right tabular-nums")}>{heading ? "" : paperFigure(row.before)}</td></tr> })}</tbody>
    </table>
  )
  return (
    <>
      <Segments label={t("which")} testId="paper-report" value={report} onPick={onPick} options={[{ key: "balance", name: t("tabs.balance") }, { key: "profit", name: t("tabs.profit") }]} />
      <article lang="az" className="mx-auto max-w-[52rem] bg-white px-3 py-6 font-serif text-[0.7rem] leading-tight text-black shadow-lg @[44rem]:px-12 @[44rem]:py-10 @[44rem]:text-sm" data-testid="forms-paper">
        <p className="ml-auto max-w-sm text-right text-[0.85em]">{PAPER.annex(report === "balance" ? 1 : 2)}</p>
        <h2 className="mt-4 text-center text-[1.3em] font-bold">{formTitle(report, "az")}</h2><p className="text-center">{formTitle(report === "balance" ? "balanceKind" : byNature ? "natureKind" : "profitKind", "az")}</p><p className="text-center">{dayAz(view.day)}</p>
        <dl className="my-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">{PAPER.head.map(([key, label]) => <div key={key} className="contents"><dt>{label}</dt><dd className="break-words border-b border-black">{view.head[key] || "\u00a0"}</dd></div>)}</dl>
        {view.steps.length > 0 && <p className="font-bold" data-testid="paper-draft">{PAPER.draft}</p>}
        <p className="text-right text-[0.85em]">{PAPER.unit}</p>
        {report === "balance" ? table(balanceRows(view.balance), formColumn("line", "az")) : byNature ? table(profitByNatureRows(view.profit, view.nature), formColumn("figure", "az")) : <>{table(profitRows(view.profit), formColumn("figure", "az"))}<h3 className="mb-2 mt-5 text-center font-bold">{formTitle("nature", "az")}</h3>{table(natureRows(view.nature), formColumn("figure", "az"))}</>}
        <div className="mt-7 space-y-5">{([[PAPER.director, view.head.director], [PAPER.accountant, view.head.accountant]] as const).map(([label, name]) => <div key={label} className="grid grid-cols-[7rem_minmax(0,1fr)_minmax(0,1fr)] items-end gap-3"><span>{label}</span><span className="border-b border-black" /><span>{name}</span></div>)}</div>
      </article>
    </>
  )
}
