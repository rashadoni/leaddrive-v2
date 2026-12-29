"use client"

/**
 * A declaration or a carrier's bill (ERP card 047k, rules D-14.1–D-14.7): on the left what was paid, on the right what each of the goods costs with it — counted by the functions the books
 * are written by. A posted paper is read as it stands, and is corrected in place.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { ArrowRight, Check, Loader2, NotebookText, Plus, Trash2 } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { BackTo } from "@/components/erp/asset-parts"
import { sumIn } from "@/components/erp/currency-parts"
import { entriesAddress } from "@/components/erp/document-entries"
import { chosen } from "@/components/erp/document-steps"
import { landedAddress, landedPaperAddress, newLandedAddress, payPaper, PriceBar, PriceLegend, useLineName, WAY_PICTURE } from "@/components/erp/landed-parts"
import { PartyPick } from "@/components/erp/party-pick"
import { GO, manat } from "@/components/erp/payment-parts"
import { ErpError, erpRequest, useErpProblem } from "@/components/erp/request"
import { Badge, BLOCK, Picture, Tag, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { isForeign } from "@/lib/erp/currency"
import { exemptOn } from "@/lib/erp/accounting-settings"
import { CUSTOMS_PARTS, customsHint, dearer, isLandedWay, landedProblems, landedSums, SPREADS, typedSum, type LandedCard, type LandedLine, type LandedPart, type LandedPlace, type LandedProblem, type LandedSource, type LandedWay, type Spread } from "@/lib/erp/landed"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { cn } from "@/lib/utils"
import { plainQuantity } from "@/lib/erp/warehouse-work"

interface Loaded { paper: LandedCard | null; closed: string | null; place: LandedPlace; mayWrite: boolean; mayPay: boolean }
/** A payment as it is typed. */
interface Row { key: string; part: LandedPart; name: string; percent: string; amount: string; vat: boolean }
let made = 0
const freshRow = (part: LandedPart, more: Partial<Row> = {}): Row => ({ key: `landed-${++made}`, part, name: "", percent: "", amount: "", vat: false, ...more })
const typed = (sum: string) => sum.replace(/\.00$/, "").replace(".", ",")
const shortPercent = (percent: string | null) => (percent === null ? "" : String(Number(percent)).replace(".", ","))
/** What stands in a declaration most often; the rest is added by a press. */
const USUAL: readonly LandedPart[] = ["duty", "fee", "vat"]
const order = (part: LandedPart) => (part === "vat" ? 99 : (CUSTOMS_PARTS as readonly string[]).indexOf(part))
const sorted = (rows: Row[]) => [...rows].sort((a, b) => order(a.part) - order(b.part))
function rowsOf(way: LandedWay, paper: LandedCard | null): Row[] {
  const own = (paper?.lines ?? []).map((line) => freshRow(line.part, { name: line.name, percent: shortPercent(line.percent), amount: typed(line.amount), vat: line.vatRate === "18" }))
  if (way === "carriage") return own.length ? own : [freshRow("service")]
  return sorted([...own, ...USUAL.filter((part) => !own.some((row) => row.part === part)).map((part) => freshRow(part))])
}
/** A row nobody filled is a payment there was none of. */
const isBlank = (row: Row) => !row.amount.trim()
const asLine = (row: Row, spread: Spread): LandedLine => ({ part: row.part, name: row.name.trim(), percent: row.part === "duty" && row.percent.trim() ? row.percent.trim() : null, amount: typedSum(row.amount) ?? row.amount.trim(), vatRate: row.part === "service" && row.vat ? "18" : "none", spread })
/** A sum inside a sentence stays on one line. */
const unbroken = (sum: string) => manat(sum).replace(/ /g, "\u00a0")
const FIELD = "h-12 rounded-xl bg-card text-base md:text-base"

export function LandedPaperPage({ id }: { id: string | null }) {
  const t = useTranslations("erpWork.landed")
  const query = useSearchParams()
  const problemText = useErpProblem()
  const organization = query.get(ORGANIZATION_PARAM) ?? "", asked = query.get("source") ?? "", wayAsked = query.get("way")
  const [data, setData] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState("")
  const load = useCallback(async (): Promise<Loaded> => {
    const of = id ? await erpRequest<{ paper: LandedCard; closed: string | null; mayWrite: boolean; mayPay: boolean }>(`/landed/${encodeURIComponent(id)}`) : null
    const source = of?.paper.sourceId ?? asked
    const place = await erpRequest<LandedPlace>(`/landed/place?${new URLSearchParams({ ...(source ? { source } : {}), ...(id ? { without: id } : {}), ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}) })}`)
    return { paper: of?.paper ?? null, closed: of?.closed ?? null, place, mayWrite: of?.mayWrite ?? place.mayWrite, mayPay: of?.mayPay ?? false }
  }, [asked, id, organization])
  useEffect(() => {
    let live = true
    load().then((next) => { if (live) { setData(next); setFailed("") } }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [load, problemText])
  if (!data) return <div className="space-y-3 p-4 md:p-6"><BackTo href={landedAddress(organization)}>{t("name")}</BackTo>{failed ? <p className="text-destructive" role="alert" data-testid="landed-failed">{failed}</p> : <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />}</div>
  const way: LandedWay = data.paper?.way ?? (isLandedWay(wayAsked) ? wayAsked : "customs")
  if (!data.place.source) return <SourcePick place={data.place} way={way} organization={organization} />
  return <Paper key={data.paper ? `${data.paper.id}|${data.paper.updatedAt}` : `new|${way}|${data.place.source.id}`} data={data} source={data.place.source} way={way} organization={organization} onAgain={async () => setData(await load())} />
}

/** Which invoice the money was paid for: from abroad first. */
function SourcePick({ place, way, organization }: { place: LandedPlace; way: LandedWay; organization: string }) {
  const t = useTranslations("erpWork.landed")
  const { day } = useDays(place.today, true)
  const foreign = (one: LandedSource) => isForeign(one.currency)
  const sources = [...place.sources.filter(foreign), ...place.sources.filter((one) => !foreign(one))]
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="landed-pick">
      <BackTo href={landedAddress(organization)}>{t("name")}</BackTo>
      <section className={cn(BLOCK, "space-y-4")}>
        <div className="flex flex-wrap items-center gap-4"><Picture name={WAY_PICTURE[way]} from="accounting" size="lg" /><div className="min-w-0 flex-1 basis-60"><h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{t("whichInvoice")}</h1><p className="text-muted-foreground">{t("whichInvoiceText")}</p></div></div>
        {sources.length ? (
          <ul className="grid gap-2.5 @[44rem]:grid-cols-2">{sources.map((one) => (
            <li key={one.id}><Link href={newLandedAddress(way, organization, one.id)} className={cn(chosen(false), "h-full min-h-20 px-3.5 py-3")} data-testid={`source-${one.id}`}>
              <Badge name={one.counterpartyName} round />
              <span className="min-w-0 flex-1"><b className="block break-words font-bold leading-snug">{one.counterpartyName || t("noSupplier")}</b><span className="block break-words text-sm leading-snug text-muted-foreground">{[day(one.date), one.goods[0]?.name].filter(Boolean).join(" · ")}</span>
                {one.papers.length > 0 && <span className="mt-1 flex flex-wrap gap-1.5">{one.papers.map((paper) => <Tag key={paper.id} tone="good">{t(paper.way === "customs" ? "hasCustoms" : "hasCarriage")}</Tag>)}</span>}</span>
              <b className="whitespace-nowrap font-bold tabular-nums">{foreign(one) ? sumIn(one.currencyAmount, one.currency) : manat(one.amount)}</b>
            </Link></li>
          ))}</ul>
        ) : <p className="text-muted-foreground" data-testid="no-sources">{t("noInvoices")}</p>}
      </section>
    </div>
  )
}

function Paper({ data, source, way, organization, onAgain }: { data: Loaded; source: LandedSource; way: LandedWay; organization: string; onAgain: () => Promise<void> }) {
  const t = useTranslations("erpWork.landed")
  const router = useRouter()
  const problemText = useErpProblem()
  const { paper, closed, place } = data
  const { day: dayText } = useDays(place.today, true)
  const posted = paper?.state === "posted", marked = paper?.state === "marked"
  const [editing, setEditing] = useState(!posted && !marked)
  const [rows, setRows] = useState<Row[]>(() => rowsOf(way, paper))
  const [spread, setSpread] = useState<Spread>(paper?.lines[0]?.spread ?? "sum")
  const [carrier, setCarrier] = useState<{ id: string; name: string } | null>(paper?.counterpartyId ? { id: paper.counterpartyId, name: paper.counterpartyName } : null)
  /** Of the carriers we know none is the one: any company is looked for. */
  const [anyCompany, setAnyCompany] = useState(false)
  const [paperNumber, setPaperNumber] = useState(paper?.paperNumber ?? "")
  const [date, setDate] = useState(paper?.date.slice(0, 10) ?? place.today)
  const [comment, setComment] = useState(paper?.comment ?? "")
  const [wrong, setWrong] = useState<(LandedProblem & { row?: string })[]>([])
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState("")
  /** One key for one press as the form stands: pressed twice, it is one paper. */
  const [key, setKey] = useState(() => crypto.randomUUID())
  const editable = data.mayWrite && editing && !closed && !marked
  const touch = () => { setKey(crypto.randomUUID()); setFailed("") }
  const change = (row: string, next: Partial<Row>) => { touch(); setWrong((before) => before.filter((one) => one.row !== row)); setRows((before) => before.map((one) => (one.key === row ? { ...one, ...next } : one))) }
  const add = (part: LandedPart) => { touch(); setRows((before) => (way === "customs" ? sorted([...before, freshRow(part)]) : [...before, freshRow(part)])) }
  const filled = rows.filter((row) => !isBlank(row)), counted = filled.filter((row) => typedSum(row.amount)).map((row) => asLine(row, spread))
  /** A company that pays no VAT has nowhere to put it but the price (card 047m). */
  const whole = exemptOn(source.vat, date)
  const sums = landedSums(counted, whole), goods = dearer(source.goods, counted, whole) ?? []
  const hint = customsHint(source.amount, rows.map((row) => ({ ...asLine(row, spread), amount: typedSum(row.amount) ?? "0" })))
  const wrongOf = (row: Row) => wrong.some((one) => one.row === row.key)
  const said = (field: LandedProblem["field"]) => wrong.find((one) => one.field === field && !one.row)

  const write = async (post: boolean) => {
    // A row that is not a sum is a mistake in a draft too; a carrier's row with a name and no sum — only when the paper is posted.
    const lines = (post || posted ? rows.filter((row) => !isBlank(row) || (row.part === "service" && (rows.length === 1 || row.name.trim()))) : filled)
    const problems = landedProblems({ way, counterpartyId: way === "carriage" ? carrier?.id : place.customs?.id ?? "customs", lines: lines.map((row) => asLine(row, spread)) }, source.goods)
      .filter((one) => post || posted || one.field === "amount").map((one) => ({ ...one, ...(one.line ? { row: lines[one.line - 1]?.key } : {}) }))
    if (problems.length) { setWrong(problems); return }
    setBusy(post ? "post" : "write")
    setFailed("")
    try {
      const body = {
        way, sourceId: source.id, counterpartyId: way === "carriage" ? carrier?.id ?? null : null, paperNumber: paperNumber.trim(), comment: comment.trim(), lines: lines.map((row) => asLine(row, spread)), key, post,
        ...(paper ? { date: date === paper.date.slice(0, 10) ? paper.date : `${date}T12:00:00`, updatedAt: paper.updatedAt, contractId: carrier?.id === paper.counterpartyId ? paper.contractId : null, paperDate: paper.paperDate } : date === place.today ? {} : { date: `${date}T12:00:00` }),
      }
      const saved = (await erpRequest<{ paper: LandedCard }>(paper ? `/landed/${encodeURIComponent(paper.id)}` : "/landed", { method: paper ? "PATCH" : "POST", body })).paper
      toast.success(t(post || posted ? "added" : "kept"))
      if (paper) await onAgain()
      else router.replace(landedPaperAddress(saved.id))
    } catch (error) {
      if (error instanceof ErpError && error.code === "LANDED_FIELD") setWrong([error.more as unknown as LandedProblem])
      setFailed(problemText(error))
    } finally { setBusy("") }
  }
  const press = async (action: "unpost" | "mark" | "unmark") => {
    setBusy(action)
    setFailed("")
    try { await erpRequest(`/landed/${encodeURIComponent(paper!.id)}`, { method: "POST", body: { action } }); await onAgain() } catch (error) { setFailed(problemText(error)) } finally { setBusy("") }
  }
  const leave = () => { setRows(rowsOf(way, paper)); setSpread(paper?.lines[0]?.spread ?? "sum"); setCarrier(paper?.counterpartyId ? { id: paper.counterpartyId, name: paper.counterpartyName } : null); setPaperNumber(paper?.paperNumber ?? ""); setDate(paper?.date.slice(0, 10) ?? place.today); setComment(paper?.comment ?? ""); setEditing(false); setWrong([]); setFailed("") }
  const missing = CUSTOMS_PARTS.filter((part) => !rows.some((row) => row.part === part))
  const others = source.papers.filter((one) => one.state === "posted")
  const sumsOf = (
    <dl className="space-y-1.5 rounded-2xl bg-muted/60 px-4 py-3.5" data-testid="paper-sums">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4"><dt className="font-semibold">{t("intoPrice")}</dt><dd className="text-xl font-extrabold tabular-nums" data-testid="sum-cost">{manat(sums.cost)}</dd></div>
      {Number(sums.vat) > 0 && <div className="flex flex-wrap items-baseline justify-between gap-x-4"><dt className="text-muted-foreground">{t(way === "customs" ? "vatTaken" : "vatLater")}</dt><dd className="font-semibold tabular-nums" data-testid="sum-vat">{manat(sums.vat)}</dd></div>}
      {Number(sums.vat) > 0 && <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-t pt-1.5"><dt className="text-muted-foreground">{t("toPay")}</dt><dd className="font-semibold tabular-nums" data-testid="sum-total">{manat(sums.total)}</dd></div>}
    </dl>
  )
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="landed-paper-page">
      <BackTo href={landedAddress(organization || source.legalEntityId)}>{t("name")}</BackTo>
      <section className={cn(BLOCK, "flex flex-wrap items-center gap-4")}>
        <Picture name={WAY_PICTURE[way]} from="accounting" size="lg" />
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-balance text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="paper-title">{t(way === "customs" ? "customsTitle" : "carriageTitle", { name: source.counterpartyName })}</h1>
          <p className="text-muted-foreground" data-testid="paper-about">{t("invoiceOf", { day: dayText(source.date), number: source.incomingNumber || source.number.replace(/^.*?-?0*(\d+)$/, "$1"), sum: isForeign(source.currency) ? `${sumIn(source.currencyAmount, source.currency)} = ${unbroken(source.amount)}` : unbroken(source.amount) })}</p>
        </div>
        {paper && <Tag tone={posted ? "good" : marked ? "bad" : "hot"} testId="paper-state">{t(`states.${paper.state}`)}</Tag>}
      </section>
      {closed && <p className="rounded-xl bg-muted px-4 py-3" data-testid="paper-closed">{t("closed", { day: dayText(closed) })}</p>}
      <div className="grid items-start gap-4 @[62rem]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <section className={cn(BLOCK, "@container space-y-5")} data-testid="paper-payments">
          {way === "carriage" && (editable && !carrier ? (
            <div className="space-y-3">
              {place.parties.length > 0 && <div><h2 className="mb-3 text-xl font-extrabold leading-snug">{t("whoCarried")}</h2><div className="grid gap-2.5 @[32rem]:grid-cols-2">{place.parties.map((one) => <button key={one.id} type="button" onClick={() => { touch(); setCarrier(one); setWrong([]) }} className={cn(chosen(false), "px-3.5")} data-testid={`carrier-${one.id}`}><Badge name={one.name} round /><b className="min-w-0 break-words font-bold leading-snug">{one.name}</b></button>)}
                {!anyCompany && <button type="button" onClick={() => setAnyCompany(true)} className={cn(chosen(false), "border-dashed border-border bg-transparent px-3.5")} data-testid="carrier-others"><span className="grid size-11 shrink-0 place-items-center rounded-full bg-muted"><Plus className="size-5" aria-hidden /></span><b className="min-w-0 font-bold leading-snug">{t("otherCompany")}</b></button>}</div></div>}
              {anyCompany || !place.parties.length ? <PartyPick side="supplier" organization={source.legalEntityId} problem={said("counterpartyId") ? t("problems.counterpartyId") : ""} onPick={(one) => { touch(); setCarrier(one); setWrong([]) }} /> : said("counterpartyId") && <FieldProblem text={t("problems.counterpartyId")} testId="problem-counterpartyId" />}
            </div>
          ) : carrier && (
            <div className="flex flex-wrap items-center gap-3.5" data-testid="carrier"><Badge name={carrier.name} round /><span className="min-w-0 flex-1 basis-40"><span className="block text-sm text-muted-foreground">{t("whoCarried")}</span><b className="block break-words text-lg font-bold leading-snug">{carrier.name}</b></span>
              {editable && <button type="button" className={cn("min-h-10 text-sm font-semibold hover:underline", GO)} onClick={() => { touch(); setCarrier(null) }} data-testid="carrier-other">{t("other")}</button>}</div>
          ))}
          {editable ? (
            <>
              <div>
                <h2 className="text-xl font-extrabold leading-snug">{t(way === "customs" ? "paidAtBorder" : "paidForWhat")}</h2>
                {way === "customs" && <p className="text-muted-foreground">{t("copyIt")}</p>}
                <ul className="mt-3 space-y-2.5">{rows.map((row) => (
                  <Asks key={row.key} row={row} wrong={wrongOf(row)} hint={row.part === "duty" ? hint.duty : row.part === "vat" ? hint.vat : null} whole={whole} removable={way === "carriage" ? rows.length > 1 : !USUAL.includes(row.part)}
                    onChange={(next) => change(row.key, next)} onRemove={() => { touch(); setWrong([]); setRows(rows.filter((one) => one.key !== row.key)) }} />
                ))}</ul>
                {said("lines") && <FieldProblem text={t("problems.lines")} testId="problem-lines" />}
                {said("sourceId") && <FieldProblem text={t("problems.sourceId")} testId="problem-sourceId" />}
                <div className="mt-3 flex flex-wrap gap-2">{way === "customs"
                  ? missing.map((part) => <Button key={part} type="button" variant="outline" className="min-h-11 border-dashed" onClick={() => add(part)} data-testid={`add-${part}`}><Plus className="size-4" aria-hidden />{t(`parts.${part}.name`)}</Button>)
                  : <Button type="button" variant="outline" className="min-h-11 border-dashed" onClick={() => add("service")} data-testid="add-service"><Plus className="size-4" aria-hidden />{t("oneMore")}</Button>}</div>
              </div>
              {source.goods.length > 1 && (
                <div className="border-t pt-4"><h2 className="mb-2.5 text-lg font-extrabold leading-snug">{t("howDivided")}</h2>
                  <div className="grid gap-2.5 @[32rem]:grid-cols-2" role="group" aria-label={t("howDivided")}>{SPREADS.map((one) => <button key={one} type="button" aria-pressed={spread === one} onClick={() => { touch(); setSpread(one) }} className={cn(chosen(spread === one), "flex-col items-start justify-center gap-0.5 px-3.5 py-3")} data-testid={`spread-${one}`}><b className="block font-bold leading-snug">{t(`spread.${one}.name`)}</b><span className="block text-sm leading-snug text-muted-foreground">{t(`spread.${one}.text`)}</span></button>)}</div></div>
              )}
              <div className="grid gap-3 border-t pt-4 @[32rem]:grid-cols-2">
                <label className="block"><span className="mb-1.5 block font-semibold">{t(way === "customs" ? "declarationNumber" : "billNumber")}</span><Input value={paperNumber} maxLength={40} onChange={(event) => { touch(); setPaperNumber(event.target.value) }} className={FIELD} autoComplete="off" data-testid="paper-number" /></label>
                <label className="block"><span className="mb-1.5 block font-semibold">{t("paperDay")}</span><input type="date" max={place.today} value={date} onChange={(event) => { if (event.target.value) { touch(); setDate(event.target.value) } }} className="h-12 w-full rounded-xl border border-input bg-card px-3 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="paper-day" /></label>
                <label className="block @[32rem]:col-span-2"><span className="mb-1.5 block font-semibold">{t("comment")}</span><Input value={comment} maxLength={1000} onChange={(event) => { touch(); setComment(event.target.value) }} className={FIELD} autoComplete="off" data-testid="paper-comment" /></label>
              </div>
            </>
          ) : paper && (
            <>
              <Written paper={paper} />
              {sumsOf}
              {posted && !editing && paper && (Number(paper.open) > 0
                ? <div className="space-y-2.5"><p className="flex flex-wrap items-baseline justify-between gap-x-4 rounded-2xl bg-primary/8 px-4 py-3.5"><b>{t("leftToPay")}</b><strong className="text-2xl font-extrabold tabular-nums" data-testid="paper-open">{manat(paper.open)}</strong></p>
                  {data.mayPay && <Button asChild className="min-h-13 w-full text-lg font-bold"><Link href={payPaper(paper)} data-testid="paper-pay">{t("pay")}</Link></Button>}</div>
                : <p className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300" data-testid="paper-paid"><Check className="size-5" aria-hidden />{t("paid")}</p>)}
              {data.mayWrite && paper && !closed && !editing && posted && <Button variant="outline" className="min-h-12 w-full text-base font-semibold" onClick={() => setEditing(true)} data-testid="paper-correct">{t("correct")}</Button>}
              {paper && (posted || (data.mayWrite && !closed)) && (
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  {posted && <Link href={entriesAddress(paper.id)} className={cn("inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold hover:underline", GO)} data-testid="paper-entries"><NotebookText className="size-4" aria-hidden /> {t("entries")}</Link>}
                  {data.mayWrite && !closed && (marked ? <Button variant="outline" disabled={Boolean(busy)} onClick={() => void press("unmark")} data-testid="paper-unmark">{t("bringBack")}</Button>
                    : <button type="button" disabled={Boolean(busy)} className="min-h-10 text-sm font-semibold text-muted-foreground hover:text-destructive hover:underline" onClick={() => void press(posted ? "unpost" : "mark")} data-testid="paper-undo">{t(posted ? "undo" : "delete")}</button>)}
                </div>
              )}
            </>
          )}
        </section>
        <section className={cn(BLOCK, "space-y-4 @[62rem]:sticky @[62rem]:top-4")} data-testid="paper-goods">
          <h2 className="text-xl font-extrabold leading-snug">{t(posted && !editing ? "costsNow" : "costsWith")}</h2>
          <Goods goods={goods.length ? goods : dearer(source.goods, []) ?? []} done={posted && !editing} />
          {others.length > 0 && <p className="text-sm leading-snug text-muted-foreground">{t("withOthers", { sum: manat(String(others.reduce((sum, one) => sum + Number(one.cost), 0).toFixed(2))) })}</p>}
          {editable && sumsOf}
          {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="paper-failed">{failed}</p>}
          {editable && (
            <div className="grid gap-2.5">
              <Button className="min-h-13 w-full text-lg font-bold" disabled={Boolean(busy)} onClick={() => void write(true)} data-testid="paper-post">{busy === "post" ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Check className="size-5" aria-hidden />}{t(posted ? "saveChange" : "addToPrice")}</Button>
              {posted ? <Button variant="outline" className="min-h-12 text-base" disabled={Boolean(busy)} onClick={leave} data-testid="paper-leave">{t("dontChange")}</Button>
                : <Button variant="outline" className="min-h-12 text-base" disabled={Boolean(busy)} onClick={() => void write(false)} data-testid="paper-keep">{busy === "write" && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("keep")}</Button>}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

/** One payment: what it is, how much, and what the customs would ask by the rule — a press puts it. */
function Asks({ row, wrong, hint, whole, removable, onChange, onRemove }: { row: Row; wrong: boolean; hint: string | null; /** The company pays no VAT: all of it is the price. */ whole: boolean; removable: boolean; onChange: (next: Partial<Row>) => void; onRemove: () => void }) {
  const t = useTranslations("erpWork.landed")
  const service = row.part === "service", offered = hint && Number(hint) > 0 && typedSum(row.amount) !== hint ? hint : null
  return (
    <li className="space-y-2.5 rounded-2xl bg-muted/60 p-3.5" data-testid={`pays-${row.part}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        {service ? <label className="min-w-0 grow basis-44"><span className="mb-1.5 block font-semibold">{t("serviceName")}</span><Input value={row.name} maxLength={200} placeholder={t("parts.service.name")} onChange={(event) => onChange({ name: event.target.value })} className={FIELD} autoComplete="off" data-testid="service-name" /></label>
          : <span className="min-w-0 grow basis-40"><b className="block font-bold leading-snug">{t(`parts.${row.part as Exclude<LandedPart, "service">}.name`)}</b><span className="block text-sm leading-snug text-muted-foreground">{t(whole && row.part === "vat" ? "vatIntoPrice" : `parts.${row.part as Exclude<LandedPart, "service">}.text`)}</span></span>}
        {row.part === "duty" && <span className="flex items-center gap-1.5"><Input value={row.percent} inputMode="decimal" placeholder="15" maxLength={8} aria-label={t("percent")} onChange={(event) => onChange({ percent: event.target.value })} className={cn(FIELD, "w-20 text-right tabular-nums")} autoComplete="off" data-testid="duty-percent" /><b>%</b></span>}
        <label className={cn("block w-40 max-sm:grow", service && "@[32rem]:self-end")}>{service && <span className="mb-1.5 block font-semibold">{t("howMuch")}</span>}
          <span className="flex items-center gap-1.5"><Input value={row.amount} inputMode="decimal" placeholder="0,00" aria-label={service ? undefined : t("sumOf", { name: t(`parts.${row.part}.name` as never) })} onChange={(event) => onChange({ amount: event.target.value })} className={cn(FIELD, "text-right font-bold tabular-nums", wrong && PROBLEM_FIELD)} autoComplete="off" data-testid={`sum-of-${row.part}`} /><b>₼</b></span></label>
        {removable && <Button type="button" variant="ghost" size="icon" className="size-11 self-end text-muted-foreground" aria-label={t("remove")} onClick={onRemove} data-testid="pays-remove"><Trash2 className="size-4" aria-hidden /></Button>}
      </div>
      {wrong && <FieldProblem text={t("problems.amount")} testId="problem-amount" />}
      {offered && <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm leading-snug text-muted-foreground" data-testid={`hint-${row.part}`}>{t(row.part === "vat" ? "hintVat" : "hintDuty", { sum: manat(offered) })}<button type="button" onClick={() => onChange({ amount: typed(offered) })} className={cn("min-h-9 font-semibold hover:underline", GO)} data-testid={`take-${row.part}`}>{t("takeIt")}</button></p>}
      {service && <label className="flex min-h-10 items-center gap-2.5"><input type="checkbox" className="size-5 shrink-0 accent-[#ea580c]" checked={row.vat} onChange={(event) => onChange({ vat: event.target.checked })} data-testid="service-vat" /><span className="font-semibold leading-snug">{t("vatInside")}{whole && row.vat && <span className="block text-sm font-normal text-muted-foreground" data-testid="service-vat-into-price">{t("vatIntoPrice")}</span>}</span></label>}
    </li>
  )
}

/** A paper that is in the books, as it reads. */
function Written({ paper }: { paper: LandedCard }) {
  const t = useTranslations("erpWork.landed")
  const nameOf = useLineName()
  const { day } = useDays(undefined, true)
  return (
    <div data-testid="paper-written">
      <h2 className="text-xl font-extrabold leading-snug">{t(paper.way === "customs" ? "paidAtBorder" : "paidForWhat")}</h2>
      <ul className="mt-1 divide-y">{paper.lines.map((line, index) => (
        <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-3" data-testid={`line-${line.part}`}>
          <span className="min-w-0"><b className="block break-words font-bold leading-snug">{nameOf(line)}{line.percent !== null && ` ${shortPercent(line.percent)} %`}</b>{(line.part === "vat" || line.vatRate === "18") && <span className="block text-sm leading-snug text-muted-foreground">{t(paper.vatInCost ? "vatIntoPrice" : line.part === "vat" ? "parts.vat.text" : "vatInside")}</span>}</span>
          <strong className="ml-auto whitespace-nowrap text-lg font-extrabold tabular-nums">{manat(line.amount)}</strong>
        </li>
      ))}</ul>
      <p className="border-t pt-3 text-muted-foreground">{[paper.paperNumber && t("numberIs", { number: paper.paperNumber }), day(paper.date), paper.lines.some((line) => line.spread === "quantity") ? t("spread.quantity.name") : "", paper.comment].filter(Boolean).join(" · ")}</p>
    </div>
  )
}

/** Each of the goods for a unit: what it was, what it is with the paper; the dearest fills the row. */
function Goods({ goods, done }: { goods: NonNullable<ReturnType<typeof dearer>>; /** It lies on them already. */ done: boolean }) {
  const t = useTranslations("erpWork.landed")
  const some = goods.some((one) => Number(one.extra) > 0), gone = goods.filter((one) => Number(one.gone) > 0)
  return (
    <div className="space-y-3">
      <ul className="space-y-3.5">{goods.slice(0, 12).map((one) => (
        <li key={one.itemId} className="space-y-1.5" data-testid={`good-${one.itemId}`}>
          <span className="flex flex-wrap items-baseline justify-between gap-x-4"><span className="min-w-0"><b className="break-words font-bold leading-snug">{one.name}</b> <span className="whitespace-nowrap text-sm text-muted-foreground">{plainQuantity(one.quantity)} {one.unit}</span></span>
            <span className="ml-auto whitespace-nowrap tabular-nums">{Number(one.extra) > 0 && <><span className="text-muted-foreground">{manat(one.unitBefore)}</span><ArrowRight className="mx-1.5 inline size-4 text-muted-foreground" aria-hidden /></>}<b className="text-lg font-extrabold" data-testid="unit-after">{manat(one.unitAfter)}</b></span></span>
          <PriceBar parts={[{ part: "before", sum: one.before }, { part: "extra", sum: one.extra }]} />
        </li>
      ))}</ul>
      {goods.length > 12 && <p className="text-sm text-muted-foreground">{t("andMore", { count: goods.length - 12 })}</p>}
      {some && <PriceLegend parts={["before", done ? "added" : "extra"]} />}
      {gone.length > 0 && some && <p className="rounded-xl bg-muted/60 px-3.5 py-3 text-sm leading-snug" data-testid="paper-gone">{t("gone", { goods: gone.slice(0, 3).map((one) => `${one.name} — ${plainQuantity(one.gone)} ${one.unit}`.trim()).join(", ") })}</p>}
    </div>
  )
}
