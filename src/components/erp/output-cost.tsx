"use client"

/**
 * «Во что обошлось каждое изделие?» (ERP card 047b; rules B-511–B-516, D-5.18; the owner's pictures docs/mockups/erp-production): what the workshop made in a
 * month beside its plan, what each product is made of, everything the workshop spent and what stays in work. The figures are the ones the closing writes; «Таблица»
 * has the two sheets of the program.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Check, ChevronDown, NotebookText } from "lucide-react"
import { entriesAddress } from "@/components/erp/document-entries"
import { LedgerPage, OrganizationSelect, Refused, Waiting } from "@/components/erp/ledger-parts"
import { MonthField } from "@/components/erp/month-field"
import { AddExpense, UnfinishedWork } from "@/components/erp/output-cost-forms"
import { OutputCostSheet } from "@/components/erp/output-cost-sheet"
import { figure, GO, manat } from "@/components/erp/payment-parts"
import { withUnit } from "@/components/erp/production-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { useMonthWords } from "@/components/erp/vat-month-parts"
import { Badge, Block, LookSwitch, Picture, Tag, useDays, useLook } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { SCALE, toUnits } from "@/lib/erp/document-math"
import { BOOK_PAGES, MONTH_CLOSE_PAGE, OUTPUT_COST_PAGE, PRODUCTION_PAGE } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { COST_SORTS, type CostSort } from "@/lib/erp/output-cost"
import type { OutputExpense, OutputProduct, OutputView } from "@/lib/erp/output-view-store"
import { cn } from "@/lib/utils"

export interface OutputAnswer { now: string; legalEntities: { id: string; name: string }[]; mayWrite: boolean; mayClose: boolean; view: OutputView }
export type OutputWork = ReturnType<typeof useOutputCost>

/** The month that is asked for, and what is written into it; the answer of a write is the page anew. */
export function useOutputCost() {
  const problemText = useErpProblem()
  const query = useSearchParams()
  const [asked, setAsked] = useState<Record<string, string>>(() => Object.fromEntries(["month", ORGANIZATION_PARAM].flatMap((one) => { const value = query?.get(one); return value ? [[one, value]] : [] })))
  const [answer, setAnswer] = useState<OutputAnswer | null>(null)
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const turn = useRef(0)
  const words = new URLSearchParams(asked).toString()
  useEffect(() => {
    const own = ++turn.current
    erpRequest<OutputAnswer>(`/month/output${words ? `?${words}` : ""}`).then((next) => { if (own === turn.current) { setAnswer(next); setFailed("") } }, (error) => { if (own === turn.current) setFailed(problemText(error)) })
  }, [words, problemText])
  const choose = (next: { month?: string; organization?: string }) => {
    if (!answer) return
    const to = { month: next.month ?? answer.view.month, [ORGANIZATION_PARAM]: next.organization ?? answer.view.legalEntityId }
    window.history.replaceState(null, "", `${OUTPUT_COST_PAGE}?${new URLSearchParams(to)}`)
    setAsked(to)
  }
  /** Says "" when it is written, and the reason when it is not: the form stands beside its own refusal. */
  const write = useCallback(async (body: object): Promise<string> => {
    if (!answer) return ""
    setBusy(true)
    const own = ++turn.current
    try {
      const { view } = await erpRequest<{ view: OutputView }>("/month/output", { method: "POST", body: { legalEntityId: answer.view.legalEntityId, month: answer.view.month, ...body } })
      if (own === turn.current) setAnswer({ ...answer, view })
      return ""
    } catch (error) { return problemText(error) } finally { setBusy(false) }
  }, [answer, problemText])
  return { answer, failed, busy, choose, write, mayWrite: Boolean(answer?.mayWrite && !answer.view.closed) }
}

const units = (sum: string) => toUnits(sum, SCALE.money)
export const SORT_COLOUR: Record<CostSort, string> = { material: "bg-orange-600", people: "bg-amber-400", other: "bg-sky-500", before: "bg-stone-400" }

export function OutputCostPage() {
  const t = useTranslations("erpWork.outputCost")
  const work = useOutputCost()
  const [look, setLook] = useLook()
  const { answer, failed } = work
  const word = useMonthWords(answer?.now ?? "")
  const back = { href: answer ? `${MONTH_CLOSE_PAGE}?${new URLSearchParams({ month: answer.view.month, [ORGANIZATION_PARAM]: answer.view.legalEntityId })}` : MONTH_CLOSE_PAGE, label: t("back") }
  if (!answer || !look) return <LedgerPage picture="production" title={t("title")} guide="outputCost" back={back} testId="output-cost">{failed ? <Refused text={failed} /> : <Waiting />}</LedgerPage>
  const { view } = answer
  return (
    <LedgerPage picture="production" title={t("title")} text={[word(view.month, "name", true), view.legalEntityName].join(" · ")} guide="outputCost" back={back} busy={work.busy} testId="output-cost" looks={<LookSwitch look={look} onChange={setLook} />}
      controls={<div className="flex flex-wrap items-center gap-2.5"><MonthField value={view.month} onChange={(month) => work.choose({ month })} label={t("month")} testId="output-month" disabled={work.busy} /><OrganizationSelect organizations={answer.legalEntities} value={view.legalEntityId} every={false} onPick={(organization) => work.choose({ organization })} /></div>}>
      {failed && <Refused text={failed} />}
      {view.restless.length > 0 && <Refused text={t("restless", { names: view.restless.join(", ") })} />}
      {look === "sheet" ? <OutputCostSheet view={view} /> : <Simple work={work} answer={answer} />}
    </LedgerPage>
  )
}

function Simple({ work, answer }: { work: OutputWork; answer: OutputAnswer }) {
  const t = useTranslations("erpWork.outputCost")
  const { view } = answer
  const word = useMonthWords(answer.now)
  const named = {
    at: word(view.month, "at"), atFirst: word(view.month, "at", true), of: word(view.month, "of"), ofFirst: word(view.month, "of", true), whom: word(view.month, "whom"), whomFirst: word(view.month, "whom", true),
  }
  const used = COST_SORTS.filter((sort) => view.products.some((one) => units(one.sorts[sort]) !== 0n))
  const widest = view.products.reduce((most, one) => { const now = [units(one.actual), units(one.plan)].reduce((a, b) => (a > b ? a : b)); return now > most ? now : most }, 1n)
  return (
    // On a wide screen the products and the closing stand beside the costs; on a phone the closing comes last.
    <div className="grid items-start gap-4 @[64rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <div className="grid min-w-0 gap-4 @max-[64rem]:contents">
        <Block title={t("products", named)} className="min-w-0" testId="output-products">
          {view.products.length === 0
            ? <div className="grid justify-items-start gap-3"><p className="text-muted-foreground">{t("nothing", named)}</p><Button asChild variant="outline" className="min-h-11"><Link href={PRODUCTION_PAGE}>{t("toWorkshop")}</Link></Button></div>
            : <>
              <p className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">{used.map((sort) => <span key={sort} className="inline-flex items-center gap-1.5"><i className={cn("size-2.5 rounded-full", SORT_COLOUR[sort])} aria-hidden />{t(`sorts.${sort}`)}</span>)}<span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-full bg-stone-300 dark:bg-stone-600" aria-hidden />{t("plan")}</span></p>
              <ul className="divide-y">{view.products.map((one, index) => <Product key={one.itemId} one={one} widest={widest} first={index === 0} />)}</ul>
              <p className="mt-3 rounded-2xl bg-muted/60 px-4 py-3 text-sm leading-snug">{t("sold")}</p>
            </>}
        </Block>
        <div className="min-w-0 @max-[64rem]:order-last"><Written answer={answer} named={named} /></div>
      </div>
      <div className="grid min-w-0 gap-4">
        <Block title={t("spent", named)} testId="output-expenses">
          {view.expenses.length === 0 ? <p className="-mt-1.5 text-muted-foreground">{t("noExpenses")}</p> : <ul className="divide-y">{view.expenses.map((one) => <Expense key={one.key} one={one} now={answer.now} />)}</ul>}
          {work.mayWrite && <AddExpense work={work} groups={view.groups} />}
          {view.expenses.length > 0 && <p className="mt-3 flex items-baseline justify-between gap-3 border-t pt-3"><b className="text-lg font-extrabold">{t("total")}</b><b className="whitespace-nowrap text-lg font-extrabold tabular-nums" data-testid="output-spent">{manat(view.spent)}</b></p>}
        </Block>
        <UnfinishedWork work={work} view={view} />
      </div>
    </div>
  )
}

/** A product: what one piece came to beside its plan, and the bar of what it is made of; pressed, it opens the calculation — the first one shows what is inside. */
function Product({ one, widest, first }: { one: OutputProduct; widest: bigint; first: boolean }) {
  const t = useTranslations("erpWork.outputCost")
  const [open, setOpen] = useState(first)
  const width = (sum: string) => ({ width: `${Math.max(0, Number((units(sum) * 1000n) / widest) / 10)}%` })
  const each = units(one.price) - units(one.planPrice), size = figure(one.price === one.planPrice ? "0.00" : (each < 0n ? `-${text(-each)}` : text(each)))
  return (
    <li className="@container/row py-3.5 first:pt-1 last:pb-1" data-testid={`product-${one.itemId}`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((before) => !before)} className="grid w-full items-center gap-x-4 gap-y-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[34rem]/row:grid-cols-[minmax(0,1fr)_auto]">
        <span className="flex min-w-0 items-center gap-3.5">
          <Badge name={one.name} />
          <span className="min-w-0 flex-1">
            <b className="block break-words leading-snug">{one.name} × {withUnit(one.quantity, one.unit)}</b>
            <span className="mt-1.5 flex h-4 overflow-hidden rounded-full bg-muted/70" aria-hidden>{COST_SORTS.map((sort) => <i key={sort} className={SORT_COLOUR[sort]} style={width(one.sorts[sort])} />)}</span>
            <span className="mt-1 block h-1.5 overflow-hidden rounded-full" aria-hidden><i className="block h-full rounded-full bg-stone-300 dark:bg-stone-600" style={width(one.plan)} /></span>
          </span>
        </span>
        <span className="flex items-center justify-between gap-3 @[34rem]/row:min-w-44 @[34rem]/row:justify-end">
          <span className="@[34rem]/row:text-right"><b className="block whitespace-nowrap text-xl font-extrabold leading-tight tabular-nums" data-testid={`price-${one.itemId}`}>{manat(one.price)}</b><span className="block whitespace-nowrap text-sm tabular-nums text-muted-foreground">{t("planned", { sum: figure(one.planPrice) })}</span>
            <Tag tone={each > 0n ? "bad" : "good"} testId={`difference-${one.itemId}`}>{each > 0n ? "+ " : ""}{size} ₼</Tag></span>
          <ChevronDown className={cn("size-5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-label={t(open ? "less" : "more")} />
        </span>
      </button>
      {open && <Calculation one={one} />}
    </li>
  )
}
const text = (sum: bigint) => `${sum / 100n}.${String(sum % 100n).padStart(2, "0")}`

/** «Из чего сложилось»: the materials with their price, the wages, the rest; and one piece of it. */
function Calculation({ one }: { one: OutputProduct }) {
  const t = useTranslations("erpWork.outputCost")
  const nameOf = (piece: OutputProduct["pieces"][number]) => (piece.sort === "before" ? t("sorts.before") : piece.waste ? t("waste", { name: piece.name }) : piece.name || piece.article || t(`sorts.${piece.sort}`))
  return (
    <div className="mt-3 rounded-2xl bg-muted/60 p-3.5" data-testid={`calculation-${one.itemId}`}>
      <ul className="grid gap-2">
        {[...one.pieces].sort((a, b) => COST_SORTS.indexOf(a.sort) - COST_SORTS.indexOf(b.sort)).map((piece) => (
          <li key={piece.key} className="flex items-baseline justify-between gap-4">
            <span className="min-w-0"><i className={cn("mr-2 inline-block size-2 rounded-full align-middle", SORT_COLOUR[piece.sort])} aria-hidden />{nameOf(piece)}{piece.quantity && !piece.waste && <span className="block pl-4 text-sm tabular-nums text-muted-foreground">{withUnit(piece.quantity, piece.unit)}{piece.price ? ` × ${figure(piece.price)}` : ""}</span>}</span>
            <b className="shrink-0 whitespace-nowrap tabular-nums">{figure(piece.amount)}</b>
          </li>
        ))}
      </ul>
      <p className="mt-3 flex items-baseline justify-between gap-4 border-t pt-2.5"><b>{t("forAll", { quantity: withUnit(one.quantity, one.unit) })}</b><b className="whitespace-nowrap tabular-nums">{manat(one.actual)}</b></p>
    </div>
  )
}

const EXPENSE_PICTURE: Record<CostSort, readonly [string, "warehouse" | "accounting"]> = { material: ["own", "warehouse"], people: ["party", "warehouse"], other: ["fee", "accounting"], before: ["draft", "warehouse"] }
function Expense({ one, now }: { one: OutputExpense; now: string }) {
  const t = useTranslations("erpWork.outputCost")
  const kinds = useTranslations("erpDocuments.kinds")
  const modules = useOrgModules()
  const { day } = useDays(now.slice(0, 10), true)
  const [picture, from] = EXPENSE_PICTURE[one.sort]
  const name = one.key === "material" ? t("sorts.material") : one.key === "before" ? t("sorts.before") : one.name || t(`sorts.${one.sort}`)
  const page = one.document && (one.document.kind !== "requisition" || modules.has("warehouse")) ? `${BOOK_PAGES[one.document.kind]}/${one.document.id}` : null
  const note = one.document ? (one.document.kind === "operation" ? t("byHand", { day: day(one.document.date) }) : `${kinds(one.document.kind)}, ${day(one.document.date)}`) : t(one.key === "before" ? "fromBefore" : "fromReleases")
  return (
    <li className="flex items-center gap-3.5 py-3 first:pt-0" data-testid={`spent-${one.sort}`}>
      <Picture name={picture} from={from} size="sm" />
      <div className="min-w-0 flex-1"><span className="block break-words leading-snug">{page ? <Link href={page} className="font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{name}</Link> : <span className="font-semibold">{name}</span>}</span><span className="block text-sm leading-snug text-muted-foreground">{one.group ? `${note} · ${one.group}` : note}</span></div>
      <b className="whitespace-nowrap tabular-nums">{manat(one.amount)}</b>
    </li>
  )
}

/** Whether the real price is in the books already, and the way to it: the month is closed on its own page. */
function Written({ answer, named }: { answer: OutputAnswer; named: Record<string, string> }) {
  const t = useTranslations("erpWork.outputCost")
  const { view } = answer
  const monthGoesOn = view.month >= answer.now.slice(0, 7)
  const month = `${MONTH_CLOSE_PAGE}?${new URLSearchParams({ month: view.month, [ORGANIZATION_PARAM]: view.legalEntityId })}`
  if (view.counted?.state === "done" && !view.counted.stale) return (
    <Block className="bg-emerald-600/8" testId="output-written">
      <div className="flex items-center gap-3.5"><span className="grid size-11 shrink-0 place-items-center rounded-full bg-emerald-600 text-white"><Check className="size-6" aria-hidden /></span><div className="min-w-0"><h2 className="text-lg font-extrabold leading-tight">{t("written")}</h2><p className="text-sm text-muted-foreground">{t("writtenText", named)}</p></div></div>
      {view.counted.document && <Button asChild variant="outline" className="mt-4 min-h-11 w-full bg-card"><Link href={entriesAddress(view.counted.document.id)}><NotebookText className="size-4" aria-hidden /> {t("entries")}</Link></Button>}
      <Link href={month} className={cn("mt-3 inline-flex min-h-8 items-center text-sm font-semibold hover:underline", GO)}>{t("toMonth", named)}</Link>
    </Block>
  )
  return (
    <Block testId="output-waiting">
      <h2 className="text-lg font-extrabold leading-tight">{t(view.counted?.stale ? "changed" : "waits")}</h2>
      <p className="mt-1.5 text-sm leading-snug text-muted-foreground">{t(view.counted?.stale ? "changedText" : "waitsText")}</p>
      {answer.mayClose && view.products.length > 0 && <Button asChild variant={monthGoesOn ? "outline" : "default"} className="mt-4 min-h-12 w-full whitespace-normal text-base font-semibold"><Link href={month} data-testid="output-close">{t(view.counted?.stale ? "closeAgain" : "close", named)}</Link></Button>}
    </Block>
  )
}
