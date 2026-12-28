"use client"

/**
 * «Сходится ли месяц?» (ERP card 048; rules D-8.1–D-8.7, A-38, D-4.3; the owner's pictures docs/mockups/erp-month-close): the figures here beside the previous program,
 * where a difference may come from, the return marked as sent, the month signed. «Таблица» has the four figures of each account and the lines that explain them.
 */
import { useState, type ChangeEvent, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, FileSpreadsheet, FileUp, Loader2 } from "lucide-react"
import { Failed } from "@/components/erp/month-close-parts"
import { useMonthCompare, type CompareWork } from "@/components/erp/month-compare-state"
import { MonthField } from "@/components/erp/month-field"
import { ledgerAddress } from "@/components/erp/ledger-state"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { useMonthWords } from "@/components/erp/vat-month-parts"
import { Block, BLOCK, LookSwitch, Picture, Tag, useDays, useLook, type PictureFolder } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { MONTH_CLOSE_PAGE } from "@/lib/erp/documents"
import { readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { NO_SETTINGS } from "@/lib/erp/ledger-reports"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { COMPARED_ACCOUNTS, FIGURES, isEmptyRow, needsReason, shownAs, type CompareRow, type Figure, type FigureLine } from "@/lib/erp/month-compare"
import type { MonthCompare } from "@/lib/erp/month-compare-store"
import type { CheckThing } from "@/lib/erp/opening-check"
import { lastDayOf } from "@/lib/erp/vat-offset"
import { cn } from "@/lib/utils"

const DRAWING: Record<CheckThing, readonly [PictureFolder, string]> = {
  goods: ["warehouse", "stock"], cash: ["accounting", "cash"], bank: ["accounting", "bank"], deposit: ["accounting", "vatacc"], customers: ["warehouse", "sale"], inputVat: ["warehouse", "vat"], splitVat: ["warehouse", "vat"],
  advanceOut: ["accounting", "pay"], suppliers: ["warehouse", "party"], advanceIn: ["accounting", "in"], budget: ["accounting", "tax"],
}
/** What a small firm looks at first; the others open when there is something to say about them. */
const FIRST: readonly string[] = ["205.01", "211.01", "223.01", "531.01", "521.02"]
const COLUMNS = "@[44rem]:grid-cols-[2.75rem_minmax(0,1fr)_10rem_8rem_8rem]"
const isZero = (sum: string) => toUnits(sum, SCALE.money) === 0n
const cardOf = (compare: MonthCompare, account: string) => ledgerAddress("card", { from: `${compare.month}-01`, to: lastDayOf(compare.month), organization: compare.legalEntityId, settings: { ...NO_SETTINGS, account } })

export function MonthComparePage() {
  const t = useTranslations("erpWork.monthCompare")
  const guide = useScreenGuide("monthCompare")
  const [look, setLook] = useLook()
  const work = useMonthCompare()
  const { answer, compare, failed } = work
  const word = useMonthWords(answer?.now ?? "")
  const back = compare ? `${MONTH_CLOSE_PAGE}?${new URLSearchParams({ month: compare.month, [ORGANIZATION_PARAM]: compare.legalEntityId })}` : MONTH_CLOSE_PAGE
  const frame = (inside: ReactNode) => (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="month-compare">
      <Link href={back} className={cn("inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold hover:underline", GO)}><ArrowLeft className="size-4" aria-hidden /> {t("back")}</Link>
      {inside}
    </div>
  )
  if (!answer || !look) return frame(failed ? <Failed text={failed} /> : <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>)
  if (!compare) return frame(<Block><p className="text-muted-foreground" data-testid="compare-no-organization">{t("noOrganization")}</p></Block>)
  const mayWrite = answer.mayWrite
  return frame(
    <>
      <section className={cn(BLOCK, "space-y-4")}>
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div className="flex min-w-0 items-center gap-4"><Picture name="turnover" />
            <div className="min-w-0"><h1 className="text-2xl font-extrabold leading-tight tracking-tight @[40rem]:text-3xl" data-testid="compare-title">{t("title", { month: word(compare.month, "name"), monthFirst: word(compare.month, "name", true) })}</h1>
              <p className="text-muted-foreground">{t("text")}</p><GuideButton guide={guide} /></div></div>
          <LookSwitch look={look} onChange={setLook} />
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <MonthField value={compare.month} onChange={(month) => work.choose({ month })} label={t("month")} testId="compare-month" disabled={work.busy} />
          {answer.legalEntities.length > 1 && <select value={compare.legalEntityId} aria-label={t("organization")} onChange={(event) => work.choose({ organization: event.target.value })} className="h-10 max-w-full rounded-lg border border-input bg-card px-3 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="compare-organization">{answer.legalEntities.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>}
          <span className="ml-auto flex flex-wrap items-center gap-2.5 max-sm:ml-0 max-sm:w-full">
            {work.saving !== "idle" && <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground" role="status" data-testid="compare-saving">{work.saving === "saving" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Check className="size-3.5" aria-hidden />} {t(work.saving)}</span>}
            {look === "sheet" && <Button asChild variant="outline" className="min-h-11 max-sm:w-full"><a href={`/api/v1/accounting/month/compare/export?${new URLSearchParams({ month: compare.month, [ORGANIZATION_PARAM]: compare.legalEntityId })}`} data-testid="compare-excel"><FileSpreadsheet className="size-4" aria-hidden /> Excel</a></Button>}
            {mayWrite && <LoadButton work={work} />}
          </span>
        </div>
      </section>
      <GuidePanel guide={guide} />
      <Failed text={failed} />
      {work.file && <FileRead work={work} />}
      {/* On a phone: the list, where the difference is from, the signature, and then what is said of the month beside it. */}
      <div className={cn("grid items-start gap-4", look === "simple" && "@[62rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]")}>
        <div className="min-w-0">{look === "sheet" ? <CompareTable work={work} compare={compare} mayWrite={mayWrite} /> : <List work={work} compare={compare} mayWrite={mayWrite} />}</div>
        <div className={cn("grid min-w-0 items-start gap-4 @[44rem]:grid-cols-2", look === "simple" && "@[62rem]:row-span-2 @[62rem]:grid-cols-1")}>
          <Where work={work} compare={compare} mayWrite={mayWrite} />
          <Sign work={work} compare={compare} mayWrite={mayWrite} now={answer.now} />
        </div>
        <div className="grid min-w-0 items-start gap-4 @[44rem]:grid-cols-2">
          <Filing key={`${compare.month}|${compare.filing?.filedOn ?? ""}|${compare.filing?.amount ?? ""}`} work={work} compare={compare} mayWrite={mayWrite} now={answer.now} />
          <Tolerance key={`${compare.tolerance?.amount ?? ""}|${compare.later?.amount ?? ""}`} work={work} compare={compare} mayWrite={mayWrite} now={answer.now} />
        </div>
      </div>
    </>,
  )
}

function LoadButton({ work }: { work: CompareWork }) {
  const t = useTranslations("erpWork.monthCompare")
  const picked = (event: ChangeEvent<HTMLInputElement>) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void work.load(file) }
  return <Button asChild variant="outline" className="min-h-11 max-sm:w-full"><label className={work.busy ? "pointer-events-none opacity-60" : "cursor-pointer"}>{work.busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FileUp className="size-4" aria-hidden />} {t("load")}<input type="file" accept=".xlsx,.csv" onChange={picked} className="sr-only" data-testid="compare-file" /></label></Button>
}
/** What the file gave, and the client's own accounts nobody has named yet (rule A-38). */
function FileRead({ work }: { work: CompareWork }) {
  const t = useTranslations("erpWork.monthCompare.file")
  const { read, unknown } = work.file!
  return (
    <section className={cn(BLOCK, "space-y-3")} data-testid="compare-file-read">
      <p className="font-semibold" role="status">{t("read", { count: read })}</p>
      {unknown.length > 0 && <>
        <p className="leading-snug text-muted-foreground">{t("unknown")}</p>
        <ul className="grid gap-2.5 @[46rem]:grid-cols-2">{unknown.map((one) => (
          <li key={one.account} className="flex flex-wrap items-center gap-3 rounded-2xl bg-muted/60 p-3.5" data-testid={`unknown-${one.account}`}>
            <span className="min-w-0 flex-1 basis-40"><b className="block break-words leading-snug">{one.account} {one.name}</b><span className="text-sm tabular-nums text-muted-foreground">{manat(one.closing)}</span></span>
            <select value="" disabled={work.busy} aria-label={t("ours", { account: one.account })} onChange={(event) => void work.name(one.account, event.target.value)} className="h-11 max-w-full rounded-xl border border-input bg-card px-3 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={`name-${one.account}`}>
              <option value="">{t("pick")}</option>{COMPARED_ACCOUNTS.map((code) => <option key={code} value={code}>{code}</option>)}
            </select>
          </li>
        ))}</ul>
      </>}
    </section>
  )
}

const useThing = () => { const t = useTranslations("erpWork.monthCompare.things"); return (row: Pick<CompareRow, "thing" | "name">) => (row.thing ? t(row.thing) : row.name) }
/** One figure of a row, typed. */
function Said({ work, row, line, of, mayWrite, label, small = false }: { work: CompareWork; row: CompareRow; line: FigureLine; of: Figure; mayWrite: boolean; label: string; small?: boolean }) {
  return <Input value={work.textOf(row.account, line, of)} onChange={(event) => work.type(row.account, line, of, event.target.value)} onBlur={() => void work.leave(row, line)} disabled={!mayWrite} inputMode="decimal" placeholder="0,00" aria-invalid={work.wrong(row.account, line, of)} aria-label={label}
    className={cn("rounded-xl bg-card text-right font-semibold tabular-nums", small ? "h-9 w-32" : "h-11 w-full", work.wrong(row.account, line, of) && "border-destructive")} data-testid={`${line}-${row.account}-${of}`} />
}
/** What is said of a row: it agrees, or by how much it does not. */
function State({ row, work }: { row: CompareRow; work: CompareWork }) {
  const t = useTranslations("erpWork.monthCompare.states")
  if (FIGURES.some((one) => work.wrong(row.account, "said", one))) return <span className="text-sm font-semibold text-destructive">{t("notNumber")}</span>
  if (row.state !== "differs") return <Tag tone={row.state === "unsaid" ? "plain" : "good"}>{t(row.state)}</Tag>
  // The closing says it best; where it agrees, a turnover does not.
  const of = (["closing", "debit", "credit", "opening"] as const).find((one) => row.difference[one] !== null && !isZero(row.difference[one]!))!
  const over = shownAs(row, of, row.difference[of]!)
  return <><b className={cn("block whitespace-nowrap tabular-nums", GO)}>{over.startsWith("-") ? "− " : "+ "}{figure(over.replace("-", ""))}</b><span className="block text-xs text-muted-foreground">{t(of === "closing" ? (over.startsWith("-") ? "less" : "more") : "turnover")}</span></>
}

function List({ work, compare, mayWrite }: { work: CompareWork; compare: MonthCompare; mayWrite: boolean }) {
  const t = useTranslations("erpWork.monthCompare")
  const nameOf = useThing()
  const [all, setAll] = useState(false)
  const shown = compare.rows.filter((row) => FIRST.includes(row.account) || row.state === "differs" || (row.state === "unsaid" && !isEmptyRow(row)))
  const rows = [...FIRST.flatMap((code) => shown.filter((row) => row.account === code)), ...shown.filter((row) => !FIRST.includes(row.account))], rest = compare.rows.filter((row) => !shown.includes(row))
  const line = (row: CompareRow) => {
    const [folder, picture] = row.thing ? DRAWING[row.thing] : (["warehouse", "chart"] as const)
    return (
      <li key={row.account} className={cn("grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-2 py-2.5", COLUMNS, row.state === "differs" ? "-mx-3 rounded-2xl bg-primary/8 px-3" : "border-b border-border/70 last:border-b-0")} data-testid={`compare-row-${row.account}`} data-state={row.state}>
        <Picture name={picture} from={folder} size="sm" />
        <span className="min-w-0"><b className="block break-words leading-snug">{nameOf(row)}</b><span className="block text-sm text-muted-foreground">{t("account", { code: row.account })}</span></span>
        <span className="@max-[44rem]:order-last @max-[44rem]:col-span-2"><span className="text-xs text-muted-foreground @[44rem]:sr-only">{t("old")}</span><Said work={work} row={row} line="said" of="closing" mayWrite={mayWrite} label={`${nameOf(row)}: ${t("old")}`} /></span>
        <span className="text-right @max-[44rem]:order-last"><span className="block text-xs text-muted-foreground @[44rem]:sr-only">{t("here")}</span><Link href={cardOf(compare, row.account)} className="whitespace-nowrap font-bold tabular-nums hover:underline" data-testid={`here-${row.account}`}>{figure(shownAs(row, "closing", row.here.closing))}</Link></span>
        <span className="text-right" data-testid={`state-${row.account}`}><State row={row} work={work} /></span>
      </li>
    )
  }
  return (
    <section className={cn(BLOCK, "min-w-0")} data-testid="compare-list">
      <div className={cn("hidden items-end gap-x-3.5 pb-1 text-right text-sm text-muted-foreground @[44rem]:grid", COLUMNS)}><span className="col-span-2" /><span>{t("old")}</span><span>{t("here")}</span><span>{t("difference")}</span></div>
      <ul>{rows.map(line)}{all && rest.map(line)}</ul>
      {rest.length > 0 && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-muted/60 px-4 py-3"><span className="min-w-0 flex-1 basis-52 leading-snug" data-testid="compare-rest">{t(rest.some((row) => row.state !== "unsaid") ? "restAgree" : "restEmpty", { count: rest.length })}</span><button type="button" aria-expanded={all} onClick={() => setAll((before) => !before)} className={cn("min-h-8 font-semibold hover:underline", GO)} data-testid="compare-all">{t(all ? "hide" : "show")}</button></div>}
    </section>
  )
}

/** Where to look for each difference: a sum of what is not kept here is written down at once (rule D-8.4). */
function Where({ work, compare, mayWrite }: { work: CompareWork; compare: MonthCompare; mayWrite: boolean }) {
  const t = useTranslations("erpWork.monthCompare.where")
  const nameOf = useThing()
  const [open, setOpen] = useState<string | null>(null)
  const { rows, counts } = compare
  const off = rows.filter((row) => row.state === "differs"), told = rows.filter((row) => row.state === "manual" || (row.outside && FIGURES.some((one) => row.outside![one] !== null)))
  const title = off.length ? t("title") : counts.unsaid ? t("unsaid", { count: counts.unsaid }) : counts.compared ? t("agree") : t("nothing")
  return (
    <Block title={title} className="min-w-0" testId="compare-where">
      {counts.compared > 0 && <div className="mb-3 flex gap-1.5" aria-hidden>{rows.filter((row) => !isEmptyRow(row)).map((row) => <span key={row.account} className={cn("h-3 flex-1 rounded-md", row.state === "differs" ? "bg-primary" : row.state === "unsaid" ? "bg-muted-foreground/25" : "bg-emerald-600")} />)}</div>}
      {!off.length && counts.unsaid > 0 && <p className="leading-snug text-muted-foreground">{t("unsaidText")}</p>}
      <ul className="divide-y">{[...off, ...told.filter((row) => !off.includes(row))].map((row) => {
        const [folder, picture] = row.thing ? DRAWING[row.thing] : (["warehouse", "chart"] as const)
        const said = row.outside?.closing ?? null, writes = open === row.account || said !== null
        return (
          <li key={row.account} className="flex items-start gap-3.5 py-3.5 first:pt-0 last:pb-0" data-testid={`where-${row.account}`}>
            <Picture name={picture} from={folder} size="sm" />
            <div className="min-w-0 flex-1"><b className="block leading-snug">{nameOf(row)}{row.difference.closing !== null && !isZero(row.difference.closing) && <> <span className="whitespace-nowrap">{manat(shownAs(row, "closing", row.difference.closing).replace("-", ""))}</span></>}</b>
              <span className="block text-sm leading-snug text-muted-foreground">{row.state === "manual" ? t("manual") : row.outside ? t("outside") : t(`hints.${row.thing ?? "bank"}`)}</span>
              {row.outside && (writes
                ? <label className="mt-2 block text-sm font-semibold">{t("outsideSum")}<span className="mt-1 block max-w-44"><Said work={work} row={row} line="outside" of="closing" mayWrite={mayWrite} label={t("outsideSum")} /></span></label>
                : mayWrite && <Button variant="outline" className="mt-2 min-h-10 bg-card font-semibold" onClick={() => setOpen(row.account)} data-testid={`outside-${row.account}`}>{t("write")}</Button>)}
              {!row.outside && <Link href={cardOf(compare, row.account)} className={cn("mt-1 inline-flex min-h-8 items-center text-sm font-semibold hover:underline", GO)} data-testid={`card-${row.account}`}>{t("card")}</Link>}</div>
          </li>
        )
      })}</ul>
    </Block>
  )
}

/** «Состояние: Сдано», «Дата отправки», the sum (rule D-8.6). */
function Filing({ work, compare, mayWrite, now }: { work: CompareWork; compare: MonthCompare; mayWrite: boolean; now: string }) {
  const t = useTranslations("erpWork.monthCompare.filing")
  const { day } = useDays(now.slice(0, 10))
  const { filing } = compare
  const [edits, setEdits] = useState(false)
  const [filedOn, setFiledOn] = useState(filing?.filedOn ?? now.slice(0, 10))
  const [amount, setAmount] = useState(filing ? figure(filing.amount) : "")
  const sum = readNumber(amount.replace(/^[−–-]/, "")), ready = sum !== null && Boolean(filedOn)
  const save = (event: FormEvent) => { event.preventDefault(); if (ready) void work.act({ action: "filing", filedOn, amount: `${/^[−–-]/.test(amount.trim()) ? "-" : ""}${sum}` }) }
  return (
    <Block title={t("title")} className="min-w-0" testId="compare-filing">
      {filing && !edits ? (
        <div className="flex items-start gap-3.5"><span className="grid size-10 shrink-0 place-items-center rounded-full bg-emerald-600/12 text-emerald-700 dark:text-emerald-300"><Check className="size-5" aria-hidden /></span>
          <div className="min-w-0"><b className="block leading-snug" data-testid="filing-said">{t("filed", { sum: manat(filing.amount) })}</b><span className="block text-sm text-muted-foreground">{day(filing.filedOn)}{filing.authorName ? `, ${filing.authorName}` : ""}</span>
            {mayWrite && <button type="button" onClick={() => setEdits(true)} className={cn("mt-1 min-h-8 text-sm font-semibold hover:underline", GO)} data-testid="filing-edit">{t("edit")}</button>}</div></div>
      ) : !mayWrite ? <p className="text-muted-foreground" data-testid="filing-none">{t("none")}</p> : (
        <form onSubmit={save} className="grid gap-3">
          <p className="-mt-1.5 text-sm leading-snug text-muted-foreground">{t("text")}</p>
          <div className="flex flex-wrap gap-3">
            <label className="min-w-0 flex-1 basis-32 text-sm font-semibold">{t("day")}<Input type="date" value={filedOn} onChange={(event) => setFiledOn(event.target.value)} className="mt-1 h-11 rounded-xl bg-card tabular-nums" data-testid="filing-day" /></label>
            <label className="min-w-0 flex-1 basis-28 text-sm font-semibold">{t("sum")}<Input value={amount} inputMode="decimal" placeholder="0,00" onChange={(event) => setAmount(event.target.value)} className="mt-1 h-11 rounded-xl bg-card text-right font-semibold tabular-nums" data-testid="filing-sum" /></label>
          </div>
          <div className="flex flex-wrap items-center gap-3"><Button type="submit" variant="outline" disabled={work.busy || !ready} className="min-h-11 bg-card font-semibold" data-testid="filing-save"><Check className="size-4" aria-hidden /> {t("save")}</Button>
            {filing && <button type="button" onClick={() => void work.act({ action: "filing", filedOn: null, amount: null })} className="min-h-8 text-sm font-semibold text-muted-foreground hover:underline" data-testid="filing-off">{t("off")}</button>}</div>
        </form>
      )}
    </Block>
  )
}

/** How much of a difference of the goods is none (rule D-8.5): set before the month, so it is offered for the next. */
function Tolerance({ work, compare, mayWrite, now }: { work: CompareWork; compare: MonthCompare; mayWrite: boolean; now: string }) {
  const t = useTranslations("erpWork.monthCompare.tolerance")
  const { day } = useDays(now.slice(0, 10))
  const { tolerance, later } = compare
  const [edits, setEdits] = useState(false)
  const [amount, setAmount] = useState("")
  const sum = readNumber(amount)
  if (!tolerance && !later && !mayWrite) return null
  return (
    <Block title={t("title")} className="min-w-0" testId="compare-tolerance">
      <p className="-mt-1.5 leading-snug text-muted-foreground" data-testid="tolerance-said">{tolerance ? t("holds", { sum: manat(tolerance.amount), day: day(tolerance.setOn) }) : t("none")}{later && later.setOn !== tolerance?.setOn ? ` ${t("later", { sum: manat(later.amount) })}` : ""}</p>
      {mayWrite && (edits
        ? <form onSubmit={(event) => { event.preventDefault(); if (sum !== null) void work.act({ action: "tolerance", amount: sum }) }} className="mt-3 flex flex-wrap items-end gap-3"><label className="min-w-0 flex-1 basis-32 text-sm font-semibold">{t("sum")}<Input value={amount} inputMode="decimal" placeholder="0,00" onChange={(event) => setAmount(event.target.value)} className="mt-1 h-11 rounded-xl bg-card text-right font-semibold tabular-nums" data-testid="tolerance-sum" /></label><Button type="submit" variant="outline" disabled={work.busy || sum === null} className="min-h-11 bg-card font-semibold" data-testid="tolerance-save"><Check className="size-4" aria-hidden /> {t("save")}</Button></form>
        : <button type="button" onClick={() => setEdits(true)} className={cn("mt-1 min-h-8 text-sm font-semibold hover:underline", GO)} data-testid="tolerance-edit">{t("edit")}</button>)}
    </Block>
  )
}

/** «Месяц сверен» (rule D-8.7): what the chief sees is what is signed. */
function Sign({ work, compare, mayWrite, now }: { work: CompareWork; compare: MonthCompare; mayWrite: boolean; now: string }) {
  const t = useTranslations("erpWork.monthCompare.sign")
  const { moment } = useDays(now.slice(0, 10), true)
  const word = useMonthWords(now)
  const named = { month: word(compare.month, "name", true) }
  const [asks, setAsks] = useState(false)
  const [reason, setReason] = useState("")
  const { signature } = compare
  if (signature?.holds) return (
    <section className="grid min-w-0 justify-items-center gap-2.5 rounded-2xl border border-emerald-600/25 bg-emerald-600/10 p-5 text-center" data-testid="compare-signed">
      <span className="grid size-14 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-7" strokeWidth={3} aria-hidden /></span>
      <h2 className="text-xl font-bold leading-tight">{t("signed", named)}</h2>
      <p className="leading-snug"><b className="block">{signature.signedBy}</b><span className="text-muted-foreground">{moment(signature.signedAt)}</span></p>
      {signature.reason && <p className="w-full break-words rounded-xl bg-card px-3 py-2 text-sm leading-snug" data-testid="signed-reason">{signature.reason}</p>}
      <p className="text-sm leading-snug text-muted-foreground">{t("signedText")}</p>
    </section>
  )
  const needs = needsReason(compare.rows)
  const press = () => { if (needs && !asks) { setAsks(true); return } void work.act({ action: "sign", fingerprint: compare.fingerprint, reason: needs ? reason.trim() : "" }) }
  return (
    <Block title={t("title")} className="min-w-0" testId="compare-sign">
      {signature && <p className="-mt-1 mb-3 rounded-xl bg-primary/10 px-3.5 py-2.5 text-sm leading-snug" data-testid="sign-void">{t("void", { name: signature.signedBy })}</p>}
      <p className="-mt-1.5 text-sm leading-snug text-muted-foreground">{t("text")}</p>
      {!mayWrite ? <p className="mt-3 font-semibold leading-snug" data-testid="sign-chief">{t("chief")}</p> : <>
        {asks && needs && <label className="mt-3 block text-sm font-semibold">{t("why")}<Textarea value={reason} rows={2} maxLength={500} autoFocus onChange={(event) => setReason(event.target.value)} className="mt-1 rounded-xl bg-card font-normal" data-testid="sign-reason" /></label>}
        <Button className="mt-3 h-auto min-h-12 w-full whitespace-normal py-2.5 text-base font-semibold leading-snug" disabled={work.busy || work.anyWrong || work.saving === "saving" || (asks && needs && !reason.trim())} onClick={press} data-testid="sign-run">{work.busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {t("run", named)}</Button>
      </>}
    </Block>
  )
}

/** The accountant's table: the four figures of each account, here and there, and the lines that explain them. */
function CompareTable({ work, compare, mayWrite }: { work: CompareWork; compare: MonthCompare; mayWrite: boolean }) {
  const t = useTranslations("erpWork.monthCompare.table")
  const cell = "whitespace-nowrap px-3 py-1.5 text-right"
  const numbers = (row: CompareRow, of: Record<Figure, string | null>) => FIGURES.map((one) => <td key={one} className={cell}>{of[one] === null ? "" : figure(shownAs(row, one, of[one]!))}</td>)
  const fields = (row: CompareRow, line: FigureLine) => FIGURES.map((one) => <td key={one} className={cell}><Said work={work} row={row} line={line} of={one} mayWrite={mayWrite} label={`${row.account} ${t(line)} ${t(one)}`} small /></td>)
  return (
    <section className={cn(BLOCK, "min-w-0 overflow-x-auto p-0 md:p-0")} data-testid="compare-table">
      <table className="w-full min-w-[60rem] text-sm tabular-nums">
        <thead className="text-xs font-semibold text-muted-foreground"><tr><th className="px-4 py-3 text-left">{t("account")}</th><th className="px-3 py-3 text-left">{t("figure")}</th>{FIGURES.map((one) => <th key={one} className="px-3 py-3 text-right">{t(one)}</th>)}</tr></thead>
        {compare.rows.map((row) => (
          <tbody key={row.account} className={cn("border-t", row.state === "differs" && "bg-primary/8")} data-testid={`table-${row.account}`} data-state={row.state}>
            <tr><td className="px-4 py-1.5 align-top" rowSpan={2 + Number(row.outside !== null) + Number(row.manual !== null) + Number(row.state !== "unsaid")}><Link href={cardOf(compare, row.account)} className="font-bold hover:underline">{row.account}</Link><span className="block max-w-60 text-xs leading-snug text-muted-foreground">{row.name}</span></td><td className="px-3 py-1.5">{t("here")}</td>{numbers(row, row.here)}</tr>
            {row.manual && <tr className="text-muted-foreground"><td className="px-3 py-1.5">{t("manual")}</td>{numbers(row, row.manual)}</tr>}
            {row.outside && <tr><td className="px-3 py-1.5">{t("outside")}</td>{fields(row, "outside")}</tr>}
            <tr><td className="px-3 py-1.5">{t("said")}</td>{fields(row, "said")}</tr>
            {row.state !== "unsaid" && <tr className={cn("font-bold", row.state === "differs" && GO)}><td className="px-3 py-1.5">{t("difference")}</td>{numbers(row, row.difference)}</tr>}
          </tbody>
        ))}
      </table>
    </section>
  )
}
