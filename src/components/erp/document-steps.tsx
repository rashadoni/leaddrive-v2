"use client"

/**
 * A document of the warehouse in three steps (the owner's mock-up docs/mockups/erp-ux, «Давай»): with whom, from where
 * and what for → what → is it right. Goods are pressed, not typed; the sheet and the change of the stock stand beside. It is the same
 * document as the accountant's sheet: the same form, commands and refusals (`document-state.tsx`); what a step does not
 * ask stands in one line «Mühasib üçün».
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Check, ChevronDown, Loader2, Minus, Plus, Search, X } from "lucide-react"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { sumIn } from "@/components/erp/currency-parts"
import { OwnAccount } from "@/components/erp/document-accounts"
import { AdvanceFact } from "@/components/erp/document-advances"
import { InManats, RateField } from "@/components/erp/document-currency"
import { DueFact } from "@/components/erp/document-due"
import { HeadFields } from "@/components/erp/document-head"
import { asksContract, ContractQuestion, useDocumentContract, WhyContract } from "@/components/erp/document-contract"
import { MixedTotals, ServiceCards, ServiceChange, ServiceRow, WithoutWarehouse } from "@/components/erp/document-services"
import { DocumentPaper, StockChange } from "@/components/erp/document-paper"
import { CounterpartyPicker } from "@/components/erp/document-pickers"
import { shown, type DocumentWork, type FormLine } from "@/components/erp/document-state"
import { DocumentRefusal } from "@/components/erp/document-refusal"
import { KeepInstead, KeptForOthers } from "@/components/erp/kept-refusal"
import { withUnit } from "@/components/erp/production-parts"
import { ScanSaid, ScanStrip, useDocumentScan, type DocumentScan } from "@/components/erp/document-scan"
import { warehouseRequest } from "@/components/erp/request"
import { useKindWords } from "@/components/erp/price-parts"
import { LineAtLoss, priceIn, SaleKind, useSalePrices, type SalePrices } from "@/components/erp/sale-prices"
import { InvoiceDifference, InvoiceField } from "@/components/erp/sale-invoice-field"
import { VatOfCompany } from "@/components/erp/document-vat"
import { Badge, BLOCK, KIND_PICTURE, Picture, Pill, StepsBar, useDays } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { signOf } from "@/lib/erp/currency"
import { fromUnits, PRICE_MODES, readNumber, SCALE, toUnits } from "@/lib/erp/document-math"
import { DOCUMENT_LIMITS, DOCUMENT_PAGES, documentDateText, incomingNumberOf, STOCK_DIRECTION, type DocumentKind } from "@/lib/erp/documents"
import { afterLine, plainQuantity, type StepItem, type StepItems, type UsualParty } from "@/lib/erp/warehouse-work"
import { cn } from "@/lib/utils"

export type Step = "who" | "goods" | "check"
const STEPS: readonly Step[] = ["who", "goods", "check"]
/**
 * The kinds of the simple look. «Ввод остатков» stays the accountant's sheet: it is loaded once, from a table.
 * «Инвентаризация» is counted shelf by shelf, not asked in steps (`document-count.tsx`).
 */
export const STEP_KINDS: readonly DocumentKind[] = ["receipt", "sale", "transfer", "requisition", "writeoff", "surplus", "stocktaking"]
/** The kinds of the three steps. */
export type SteppedKind = Exclude<DocumentKind, "opening" | "stocktaking">
/** What a document of the organization's own accord is made for: said in «Основание», and where there is none — in the comment. */
const REASONS = ["one", "two", "three", "four"] as const
type ReasonKind = "requisition" | "writeoff" | "surplus"
const asksReason = (kind: DocumentKind): kind is ReasonKind => kind === "requisition" || kind === "writeoff" || kind === "surplus"
const REASON_FIELD: Record<ReasonKind, "comment" | "basis"> = { requisition: "comment", writeoff: "basis", surplus: "basis" }

export const CHOICE = "flex min-h-[4.25rem] w-full items-center gap-3 rounded-2xl border-2 border-transparent bg-muted/60 p-2.5 text-left transition-colors hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
export const chosen = (on: boolean) => cn(CHOICE, on && "border-primary bg-primary/8 hover:border-primary")
const MAIN = "min-h-12 px-7 text-base font-semibold max-sm:grow max-sm:px-4"
const SIDE = "min-h-12 px-5 text-base max-sm:px-3"

/** Where the thing that keeps the document from going is asked. */
const stepOf = (problem: { field: string; line: number }): Step => (problem.line > 0 ? "goods" : problem.field === "incomingNumber" ? "check" : "who")

/** The stock of the document's warehouse, with what this posted document itself has already moved put back. */
export function useStepItems(work: DocumentWork, search: string, all: boolean, first: string, /** «Başqa qiymət» of a sale (card 047g). */ priceKind = "") {
  const { base, kind, card, form, posted } = work
  const [data, setData] = useState<StepItems | null>(null)
  const [failed, setFailed] = useState(false)
  /** Another window was opened to add an item: on coming back the goods are asked for once more. */
  const awaited = useRef(false)
  const [again, setAgain] = useState(0)
  useEffect(() => {
    const back = () => { if (awaited.current) { awaited.current = false; setAgain((times) => times + 1) } }
    window.addEventListener("focus", back)
    return () => window.removeEventListener("focus", back)
  }, [])
  const own = useMemo(() => [...new Set((form?.lines ?? []).map((line) => line.itemId).filter(Boolean))].slice(0, 100), [form?.lines])
  const latest = useRef(own)
  useEffect(() => { latest.current = own }, [own])
  // A line pressed on its card brings its own stock; goods that came another way — a draft, an invoice — are asked for.
  const unknown = data ? own.filter((id) => !(id in data.held) && !data.items.some((one) => one.id === id)).join(",") : ""
  const answered = useRef("")
  const { legalEntityId = "", warehouseId = "", date = "", counterpartyId = "" } = form ?? {}
  useEffect(() => {
    if (!legalEntityId || !warehouseId || !date) return
    const place = [legalEntityId, warehouseId, date, counterpartyId, search, all, again, priceKind].join("|")
    if (answered.current === place && !unknown) return
    let live = true
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ organization: legalEntityId, warehouse: warehouseId, at: date, ...(counterpartyId ? { counterparty: counterpartyId } : {}), ...(priceKind ? { priceKind } : {}), ...(search ? { search } : {}), ...(all ? { all: "1" } : {}), ...(first ? { first } : {}), ...(latest.current.length ? { own: latest.current.join(",") } : {}) })
      warehouseRequest<StepItems>(`${base}/goods?${query.toString()}`)
        .then((answer) => { if (live) { answered.current = place; setData(answer); setFailed(false) } })
        .catch(() => { if (live) setFailed(true) })
    }, search ? 250 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [again, all, base, counterpartyId, date, first, legalEntityId, priceKind, search, unknown, warehouseId])
  const held = useCallback((itemId: string): string | undefined => {
    const stock = data?.items.find((one) => one.id === itemId)?.stock ?? data?.held[itemId]
    if (stock === undefined || !posted || !card || card.warehouseId !== warehouseId || card.legalEntityId !== legalEntityId) return stock
    const mine = card.lines.filter((line) => line.itemId === itemId).reduce((sum, line) => sum + toUnits(line.quantity, SCALE.quantity), 0n)
    return fromUnits(toUnits(stock, SCALE.quantity) + (STOCK_DIRECTION[kind] === "out" ? mine : -mine), SCALE.quantity)
  }, [card, data, kind, legalEntityId, posted, warehouseId])
  return { data, failed, held, awaitNew: () => { awaited.current = true } }
}

export function DocumentSteps({ work, at = null, onStep }: { work: DocumentWork; /** The step left for the accountant's sheet: the way back leads to it. */ at?: Step | null; onStep: (step: Step) => void }) {
  const t = useTranslations("erpWork.steps")
  const kindWords = useTranslations(`erpWork.kinds.${work.kind as SteppedKind}`)
  const words = useTranslations("erpDocuments")
  const router = useRouter()
  const { kind, card, form, busy, failed, posted, entities, invoice, left, totals, write, problemFor } = work
  const complete = (step: Step) => {
    const problem = problemFor(true)
    if (!form) return false
    if (step === "goods") return form.lines.length > 0 && !(problem && stepOf(problem) === "goods")
    return !problem || stepOf(problem) !== step
  }
  // A new one starts from the first question; one that is already filled opens where something is missing, or on the last step.
  const [first] = useState<Step>(() => ((!card && !form?.lines.length) || !complete("who") ? "who" : !complete("goods") ? "goods" : "check"))
  const step = at ?? first
  const [reached, setReached] = useState(() => Math.max(STEPS.indexOf(first), STEPS.indexOf(step)))
  /** The step whose questions were left unanswered: said at their places after the first press, not before. */
  const [asked, setAsked] = useState<Step | null>(null)
  const [search, setSearch] = useState("")
  const [all, setAll] = useState(false)
  // «Sat» beside an item found on the panel: the new document opens with it.
  const wanted = useSearchParams().get("item") ?? ""
  const sale = useSalePrices(work)
  const goods = useStepItems(work, search.trim(), all, card ? "" : wanted, sale?.asked)
  const brought = useRef(false)
  const { addItem } = work
  useEffect(() => {
    const item = !card && wanted && !brought.current ? goods.data?.items.find((one) => one.id === wanted) : undefined
    if (!item) return
    brought.current = true
    addItem(item)
  }, [addItem, card, goods.data, wanted])
  const top = useRef<HTMLDivElement>(null)
  const scan = useDocumentScan(work, { add: work.addScanned })
  /** How many of an item stand in the document: said after each scan. */
  const inDocument = (itemId: string) => plainQuantity(readNumber(form?.lines.find((line) => line.itemId === itemId)?.quantity ?? "") ?? "0")
  // A code nobody has is asked about where the goods are.
  const asking = Boolean(scan.unknown)
  useEffect(() => {
    if (asking && step !== "goods") { onStep("goods"); setReached((before) => Math.max(before, STEPS.indexOf("goods"))) }
  }, [asking, onStep, step])
  if (!form) return null

  const way = STOCK_DIRECTION[kind]
  const missingOf = (line: FormLine) => {
    const held = goods.data?.guarded && line.itemId && !line.service ? goods.held(line.itemId) : undefined
    return way && held !== undefined ? afterLine(way, held, line.quantity).missing : 0n
  }
  const short = form.lines.some((line) => missingOf(line) > 0n)
  const go = (next: Step) => {
    onStep(next)
    setAsked(null)
    setReached((before) => Math.max(before, STEPS.indexOf(next)))
    if ((top.current?.getBoundingClientRect().top ?? 0) < 0) top.current?.scrollIntoView({ block: "start" })
  }
  const forward = async () => {
    if (!complete(step) || (step === "goods" && short)) { setAsked(step); return }
    // A contract typed in the first step is written now: the next document finds it.
    if (step === "who" && (await work.settleContract()) === null) return
    go(STEPS[STEPS.indexOf(step) + 1])
  }
  const post = () => {
    const problem = problemFor(true)
    const at = problem ? stepOf(problem) : form.lines.length === 0 || short ? "goods" : null
    if (at && at !== "check") { go(at); setAsked(at); return }
    void write("post")
  }
  const buttons = (main: React.ReactNode, side?: React.ReactNode) => (
    // On a phone the way on stays in sight while goods are being pressed.
    <div className="mt-6 flex flex-wrap items-center gap-2.5 max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-4 max-sm:-mb-4 max-sm:rounded-b-2xl max-sm:border-t max-sm:bg-card max-sm:p-3" data-testid="step-buttons">
      {main}{side}
      {step !== "who" && <Button variant="ghost" className={cn(SIDE, "text-orange-800 dark:text-orange-300")} onClick={() => go(STEPS[STEPS.indexOf(step) - 1])} disabled={busy} data-testid="step-back">{t("back")}</Button>}
    </div>
  )

  return (
    <div ref={top} className="@container" data-testid="document-by-steps">
      <div className="grid items-start gap-4 @[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <section className={cn(BLOCK, "@container")}>
          <div className="mb-4 flex flex-wrap items-center gap-3.5">
            <Picture name={KIND_PICTURE[kind]} />
            <div className="min-w-0 flex-1">
              <h1 className="text-2xl font-extrabold leading-tight">{kindWords(posted ? "edit" : "title")}</h1>
              <p className="text-sm text-muted-foreground">{words(`kinds.${kind}`)}{card ? ` ${card.number}` : ""}</p>
              <p className="mt-1 leading-snug" data-testid="kind-means">{kindWords("means")}</p>
            </div>
          </div>
          <StepsBar steps={STEPS.map((key) => ({ key, name: key === "check" ? t("check") : kindWords(`step.${key}`) }))} at={step} reached={reached} onGo={go} />
          <DocumentRefusal text={failed} invoiceId={form.invoiceId} />
          <KeptForOthers work={work} className="mb-4" />
          {step !== "goods" && <ScanSaid scan={scan} held={inDocument} />}

          {step === "who" && (
            <>
              <WhoStep work={work} asked={asked === "who"} />
              {buttons(<Button className={MAIN} onClick={() => void forward()} disabled={!entities.length} data-testid="step-next">{t("next")}</Button>)}
            </>
          )}
          {step === "goods" && (
            <>
              <GoodsStep work={work} sale={sale} scan={scan} inDocument={inDocument} goods={goods} search={search} onSearch={setSearch} all={all} onAll={() => setAll(true)} asked={asked === "goods"} missingOf={missingOf} />
              {invoice && <div className="mt-4"><InvoiceDifference invoice={invoice} total={totals.total} left={left} /></div>}
              {buttons(<Button className={MAIN} onClick={() => void forward()} data-testid="step-next">{t("toCheck")}</Button>)}
              {asked === "goods" && form.lines.length === 0 && <FieldProblem text={t(work.mixed ? "noLines" : "noGoods")} testId="problem-goods" />}
            </>
          )}
          {step === "check" && (
            <>
              <CheckStep work={work} onGo={go} />
              {invoice && <div className="mt-4"><InvoiceDifference invoice={invoice} total={totals.total} left={left} /></div>}
              <KeepInstead work={work} onKept={() => router.push("/warehouse/reserved")} />
              <p className="-mb-2 mt-5 text-sm leading-snug text-muted-foreground" data-testid="post-means">{t(posted ? "postAgainMeans" : "postMeans")}</p>
              {buttons(
                <Button className={MAIN} onClick={post} disabled={busy} data-testid="step-post">
                  {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {!/[1-9]/.test(totals.total) ? t("postPlain") : work.currency ? t("postIn", { sum: sumIn(totals.total, work.currency.code) }) : t("post", { total: shown(totals.total, SCALE.money) })}
                </Button>,
                // A posted document has no draft: its correction is posted (rule D-1.3).
                !posted && <Button variant="outline" className={SIDE} onClick={() => void write("write", "/warehouse")} disabled={busy} data-testid="step-draft">{t("draft")}</Button>,
              )}
            </>
          )}
        </section>
        <aside className="min-w-0">
          <DocumentPaper work={work} />
          {step === "who" && asksContract(work) && <WhyContract />}
          <StockChange work={work} held={goods.held} />
          <ServiceChange work={work} />
        </aside>
      </div>
    </div>
  )
}

export const Question = ({ children, second = false }: { children: React.ReactNode; second?: boolean }) => <h2 className={cn("mb-3 text-xl font-extrabold leading-snug", second && "mt-7")}>{children}</h2>

/** With whom, from where and to where, what for, and — where there are several — for which organization. */
function WhoStep({ work, asked }: { work: DocumentWork; asked: boolean }) {
  const t = useTranslations("erpWork.steps")
  const kindWords = useTranslations(`erpWork.kinds.${work.kind as SteppedKind}`)
  const { kind, form, entities, warehouses, has, change, chooseWarehouse } = work
  const parting = has("toWarehouse")
  // With two warehouses there is one place to go to.
  const only = parting && form?.warehouseId && !form.toWarehouseId && warehouses.length === 2 ? warehouses.find((one) => one.id !== form.warehouseId)?.id : undefined
  useEffect(() => {
    if (only) change({ toWarehouseId: only })
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `change` is made anew on every drawing
  }, [only])
  if (!form) return null
  return (
    <>
      {!entities.length && (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl bg-primary/8 p-4" data-testid="no-organization">
          <p className="min-w-0 flex-1 font-semibold">{t("noOrganization")}</p>
          <Button asChild variant="outline"><Link href="/accounting/settings/organizations">{t("writeOrganization")}</Link></Button>
        </div>
      )}
      {kind === "receipt" && !work.card && <LoadedInvoices />}
      {/* Rent and the internet come without goods: they have steps of their own (card 036). */}
      {kind === "receipt" && !work.card && <p className="mb-5 text-muted-foreground">{t("isService")} <Link href={`${DOCUMENT_PAGES.receipt}/new?operation=services`} className="font-semibold text-orange-800 hover:underline dark:text-orange-300" data-testid="to-service">{t("toService")}</Link></p>}
      {has("counterparty") && <Party work={work} asked={asked} />}
      {has("contract") && <ContractQuestion work={work} asked={asked} />}
      <Question second={has("counterparty")}>{kindWords("where")}</Question>
      {/* The goods do not go to the warehouse they leave: chosen as the first, it stops being the second. */}
      <WarehouseCards work={work} field="warehouseId" asked={asked} onChoose={(id) => { chooseWarehouse(id); if (parting && form.toWarehouseId === id) change({ toWarehouseId: "" }) }} />
      <WithoutWarehouse work={work} />
      {parting && (
        <>
          <Question second>{kindWords("whereTo")}</Question>
          <WarehouseCards work={work} field="toWarehouseId" without={form.warehouseId} asked={asked} onChoose={(toWarehouseId) => change({ toWarehouseId })} />
        </>
      )}
      {asksReason(kind) && <Reason work={work} kind={kind} />}

      {entities.length > 1 && (
        <>
          <Question second>{t("organization")}</Question>
          <Organizations work={work} asked={asked} />
        </>
      )}
    </>
  )
}

/** The supplier's e-qaimə is loaded already: the goods are received by it, nothing is typed (card 024a). */
function LoadedInvoices() {
  const t = useTranslations("erpWork.incoming")
  const [count, setCount] = useState(0)
  useEffect(() => {
    let live = true
    warehouseRequest<{ counts?: { waiting: number } }>("/eqaime").then((answer) => { if (live) setCount(answer?.counts?.waiting ?? 0) }).catch(() => {})
    return () => { live = false }
  }, [])
  if (!count) return null
  return (
    <div className="mb-6 flex flex-wrap items-center gap-3.5 rounded-2xl bg-primary/8 p-3.5" data-testid="loaded-invoices">
      <Picture name="eqaime" size="sm" />
      <div className="min-w-0 flex-1 basis-56"><p className="font-bold leading-snug">{t("typeLess")}</p><p className="text-sm text-muted-foreground">{t("typeLessText", { count })}</p></div>
      <Button asChild variant="outline" className="min-h-11"><Link href="/warehouse/eqaime">{t("fromEqaime")}</Link></Button>
    </div>
  )
}

export function Organizations({ work, asked }: { work: DocumentWork; asked: boolean }) {
  const words = useTranslations("erpDocuments")
  const { form, entities, change } = work
  return (
    <>
      <div className="flex flex-wrap gap-2">{entities.map((one) => <Pill key={one.id} on={form?.legalEntityId === one.id} onPress={() => change({ legalEntityId: one.id })} testId={`organization-${one.id}`}>{one.name}</Pill>)}</div>
      {asked && !form?.legalEntityId && <FieldProblem text={words("problems.legalEntityId")} testId="problem-legalEntityId-0" />}
    </>
  )
}

/** Who brought it, who takes it: those of the last documents as cards, anyone else by name or VÖEN. */
export function Party({ work, asked }: { work: DocumentWork; asked: boolean }) {
  const t = useTranslations("erpWork.steps")
  const kindWords = useTranslations(`erpWork.kinds.${work.kind as SteppedKind}`)
  const words = useTranslations("erpDocuments")
  const { base, form, change } = work
  const { day } = useDays(form?.date.slice(0, 10), true)
  const [parties, setParties] = useState<UsualParty[] | null>(null)
  useEffect(() => {
    let live = true
    warehouseRequest<{ parties: UsualParty[] }>(`${base}/parties`).then((answer) => { if (live) setParties(answer.parties) }).catch(() => { if (live) setParties([]) })
    return () => { live = false }
  }, [base])
  if (!form) return null
  const known = parties ?? []
  const other = form.counterpartyId && !known.some((one) => one.id === form.counterpartyId)
  const party = (one: { id: string; name: string }, text: string) => (
    <button key={one.id} type="button" className={chosen(form.counterpartyId === one.id)} aria-pressed={form.counterpartyId === one.id} onClick={() => change({ counterpartyId: one.id, counterpartyName: one.name })} data-testid={`party-${one.id}`}>
      <Badge name={one.name} round />
      <span className="min-w-0"><span className="block break-words font-bold leading-snug">{one.name}</span>{text && <span className="block text-sm leading-snug text-muted-foreground">{text}</span>}</span>
      {form.counterpartyId === one.id && <Check className="ml-auto size-5 shrink-0 text-primary" aria-hidden />}
    </button>
  )
  return (
    <>
      <Question>{form.operation === "services" ? t("whoServed") : kindWords("who")}</Question>
      {!parties ? <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={words("loading")} /> : (
        <div className="grid gap-2.5 @[34rem]:grid-cols-2" data-testid="usual-parties">
          {other && party({ id: form.counterpartyId, name: form.counterpartyName }, "")}
          {known.map((one) => party(one, one.last.total === null ? t("lastNoSum", { day: day(one.last.date), count: one.last.count }) : kindWords("last", { day: day(one.last.date), count: one.last.count, total: shown(one.last.total, SCALE.money) })))}
        </div>
      )}
      <div className="mt-3 grid items-end gap-3 @[34rem]:grid-cols-[minmax(0,1fr)_auto]">
        <div>
          <Label htmlFor="document-counterparty">{t(known.length || other ? "otherParty" : "findParty")}</Label>
          {/* The chosen one stands on its card; the search starts empty. */}
          <CounterpartyPicker form={{ ...form, counterpartyName: "" }} disabled={false} invalid={asked && !form.counterpartyId} keeps={false} onPick={(one) => change({ counterpartyId: one.id, counterpartyName: one.name })} />
        </div>
        <Button asChild variant="outline" className="min-h-10"><Link href="/warehouse/counterparties/new" target="_blank">{t("newParty")}</Link></Button>
      </div>
      {asked && !form.counterpartyId && <FieldProblem text={words("problems.counterpartyId")} testId="problem-counterpartyId-0" />}
    </>
  )
}

/** The warehouses to press; a company with many of them chooses from a list. */
export function WarehouseCards({ work, field, without, asked, onChoose }: { work: DocumentWork; field: "warehouseId" | "toWarehouseId"; /** Not offered: the one the goods leave. */ without?: string; asked: boolean; onChoose: (id: string) => void }) {
  const t = useTranslations("erpWork.steps")
  const words = useTranslations("erpDocuments")
  const { form, warehouses } = work
  if (!form) return null
  const at = form[field]
  const offered = warehouses.filter((one) => one.id !== without)
  const prefix = field === "warehouseId" ? "warehouse" : "to-warehouse"
  return (
    <>
      {offered.length > 8 ? (
        <select value={at} onChange={(event) => onChoose(event.target.value)} aria-label={words("head.warehouse")} className={cn("h-12 w-full rounded-xl border border-input bg-background px-3 text-base", asked && !at && PROBLEM_FIELD)} data-testid={`document-${prefix}`}>
          <option value="">{words("head.chooseWarehouse")}</option>
          {offered.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
        </select>
      ) : offered.length > 0 ? (
        <div className="grid gap-2.5 @[34rem]:grid-cols-2" data-testid={`${prefix}-cards`}>
          {offered.map((one) => (
            <button key={one.id} type="button" className={chosen(at === one.id)} aria-pressed={at === one.id} onClick={() => onChoose(one.id)} data-testid={`${prefix}-${one.id}`}>
              <Picture name="stock" size="sm" />
              <span className="min-w-0"><span className="block break-words font-bold leading-snug">{one.name}</span>{one.responsible && <span className="block text-sm leading-snug text-muted-foreground">{t("inCharge", { name: one.responsible })}</span>}</span>
              {at === one.id && <Check className="ml-auto size-5 shrink-0 text-primary" aria-hidden />}
            </button>
          ))}
        </div>
      ) : warehouses.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-primary/8 p-4" data-testid={`no-${prefix}`}>
          <p className="min-w-0 flex-1 font-semibold">{t("oneWarehouse")}</p>
          <Button asChild variant="outline"><Link href="/warehouse/warehouses/new" target="_blank">{t("newWarehouse")}</Link></Button>
        </div>
      )}
      {asked && !at && !(field === "warehouseId" && form.withoutWarehouse) && <FieldProblem text={words(`problems.${field}`)} testId={`problem-${field}-0`} />}
    </>
  )
}

/** «Niyə?»: a word to press or one's own; it may stay empty, as in the program. */
function Reason({ work, kind }: { work: DocumentWork; kind: ReasonKind }) {
  const t = useTranslations("erpWork.steps")
  const kindWords = useTranslations(`erpWork.kinds.${kind}`)
  const { form, change } = work
  const field = REASON_FIELD[kind]
  if (!form) return null
  const say = (text: string) => change(field === "basis" ? { basis: text } : { comment: text })
  return (
    <>
      <Question second>{kindWords("why")}</Question>
      <div className="flex flex-wrap gap-2" data-testid="reasons">
        {REASONS.map((one) => { const text = kindWords(`reasons.${one}`); const on = form[field].trim() === text; return <Pill key={one} on={on} onPress={() => say(on ? "" : text)} testId={`reason-${one}`}>{text}</Pill> })}
      </div>
      <Input value={form[field]} maxLength={field === "basis" ? DOCUMENT_LIMITS.basis : DOCUMENT_LIMITS.comment} onChange={(event) => say(event.target.value)} placeholder={t("ownReason")} aria-label={kindWords("why")} className="mt-2.5 h-11 rounded-xl text-base" data-testid="own-reason" autoComplete="off" />
    </>
  )
}

/** The goods: cards to press, and under them what is already in the document. */
function GoodsStep({ work, sale, scan, inDocument, goods, search, onSearch, all, onAll, asked, missingOf }: {
  work: DocumentWork; sale: SalePrices | null; scan: DocumentScan; inDocument: (itemId: string) => string; goods: ReturnType<typeof useStepItems>; search: string; onSearch: (text: string) => void; all: boolean; onAll: () => void; asked: boolean; missingOf: (line: FormLine) => bigint
}) {
  const reserve = useTranslations("erpWork.reserve")
  const t = useTranslations("erpWork.steps")
  const kindWords = useTranslations(`erpWork.kinds.${work.kind as SteppedKind}`)
  const { kind, form, invoicesOpen, invoice, setInvoice, setLeft, change, addItem, fillings, busy } = work
  const prices = useKindWords()
  const list = useRef<HTMLDivElement>(null)
  if (!form) return null
  const selling = STOCK_DIRECTION[kind] === "out"
  const byInvoice = fillings.find((one) => one.key === "by-invoice")
  const press = (item: StepItem) => {
    const line = form.lines.find((one) => one.itemId === item.id)
    if (!line) addItem(item)
    // Pressed again, it leads to its own line. A finger keeps picking: the keyboard of a phone is not thrown up.
    if (line || window.matchMedia?.("(pointer: fine)").matches) {
      requestAnimationFrame(() => { const field = list.current?.querySelector<HTMLInputElement>(`[data-item="${item.id}"] input`); field?.focus(); field?.select() })
    }
  }
  const shownItems = goods.data?.items ?? [], mixed = work.mixed
  // Goods chosen before «Anbar lazım deyil» stay in sight: they are what keeps the document from going without a warehouse.
  const withGoods = !form.withoutWarehouse
  const inOrder = form.lines.map((line, index) => ({ line, no: index + 1 })), goodsLines = inOrder.filter(({ line }) => !line.service), serviceLines = inOrder.filter(({ line }) => line.service)
  const rest = goods.data ? goods.data.total - shownItems.length : 0
  return (
    <>
      {invoicesOpen && (
        <div className={cn("mb-5 grid items-end gap-3 rounded-2xl bg-muted/60 p-3.5", form.invoiceId && byInvoice && "@[34rem]:grid-cols-[minmax(0,1fr)_auto]")} data-testid="by-invoice">
          <InvoiceField chosen={invoice} counterpartyId={form.counterpartyId} disabled={false} onPick={(one) => { setInvoice(one); setLeft([]); change({ invoiceId: one?.id ?? "" }) }} />
          {form.invoiceId && byInvoice && <Button variant="outline" className="min-h-10" onClick={byInvoice.onFill} disabled={busy} data-testid="fill-by-invoice">{t(form.lines.length ? "refillByInvoice" : "fillByInvoice")}</Button>}
          {!form.invoiceId && <p className="-mt-1 text-sm text-muted-foreground" data-testid="invoice-optional">{t("invoiceOptional")}</p>}
        </div>
      )}
      {sale && <SaleKind work={work} sale={sale} data={goods.data} />}
      <Question>{withGoods ? kindWords("what") : t("whichService")}</Question>
      {withGoods && <>
      <ScanStrip work={work} scan={scan} held={inDocument} />
      {mixed && <h3 className="mb-2.5 text-lg font-bold">{t("goodsTitle")}</h3>}
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input value={search} onChange={(event) => onSearch(event.target.value)} placeholder={t("findGoods")} aria-label={t("findGoods")} className="h-12 rounded-xl pl-12 text-base" data-testid="goods-search" autoComplete="off" />
      </div>
      {goods.failed && !goods.data && <p className="text-destructive" role="alert">{t("goodsFailed")}</p>}
      {!goods.data && !goods.failed && <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("findGoods")} />}
      {goods.data && (
        <>
          <div className="grid grid-cols-2 gap-2 @[46rem]:grid-cols-3" data-testid="goods-cards">
            {shownItems.map((item) => {
              const on = form.lines.some((line) => line.itemId === item.id)
              const stock = goods.held(item.id) ?? item.stock
              const none = !/[1-9]/.test(stock) || stock.startsWith("-")
              return (
                <button key={item.id} type="button" className={cn(chosen(on), "min-h-16 p-2 @max-[46rem]:last:odd:col-span-2")} aria-pressed={on} onClick={() => press(item)} data-testid={`goods-${item.id}`}>
                  <span className="@max-[30rem]:hidden"><Badge name={item.name} size="sm" /></span>
                  <span className="min-w-0 @max-[30rem]:px-1"><span className="block break-words text-[0.95rem] font-bold leading-snug">{item.name}</span>
                    <span className={cn("block text-sm leading-snug text-muted-foreground", selling && none && "text-orange-800 dark:text-orange-300")}>
                      {selling ? (none ? t("noneThere") : item.free !== undefined ? reserve("freeOf", { free: plainQuantity(item.free), stock: withUnit(stock, item.unit) }) : t("there", { amount: plainQuantity(stock), unit: item.unit })) : item.price ? `${shown(item.price, SCALE.price)} ₼` : t("there", { amount: plainQuantity(stock), unit: item.unit })}
                    </span></span>
                </button>
              )
            })}
          </div>
          {!shownItems.length && <p className="py-3 text-muted-foreground" data-testid="goods-none">{search ? t("nothingFound", { search }) : t("noNomenclature")}</p>}
          {!search && !all && rest > 0 && <Button variant="outline" className="mt-3 min-h-11 w-full" onClick={onAll} data-testid="goods-all"><Plus className="size-4" aria-hidden /> {t("otherGoods", { count: rest })}</Button>}
          {(search || all) && rest > 0 && <p className="mt-3 text-sm text-muted-foreground">{t("typeMore", { count: rest })}</p>}
          {/* A new item is made in a window of its own; back here, the list is read again. */}
          <p className="mt-3 text-sm text-muted-foreground" data-testid="goods-new">{t("notInList")} <Link href="/warehouse/nomenclature/new" target="_blank" onClick={goods.awaitNew} className="inline-flex min-h-6 items-center font-semibold text-orange-800 hover:underline dark:text-orange-300">{t("newGoods")}</Link></p>
        </>
      )}
      </>}
      {mixed && <ServiceCards work={work} />}
      {form.lines.length > 0 && (
        <div ref={list} className="mt-6" data-testid="goods-lines">
          <h3 className="mb-1 font-bold">{t("inDocument", { count: form.lines.length })}</h3>
          {work.needsPrice && <p className="mb-2 text-sm leading-snug text-muted-foreground" data-testid="why-price">{t("whyPrice")}</p>}
          {goodsLines.map(({ line, no }) => <GoodsLine key={line.key} work={work} line={line} no={no} asked={asked} held={goods.held(line.itemId)} missing={missingOf(line)} last={goods.data?.lastPrices?.[line.itemId]} bought={goods.data?.bought?.[line.itemId]} price={kind === "sale" ? priceIn(goods.data, line.itemId) : undefined} kindName={sale?.kind ? prices.name(sale.kind) : ""} />)}
          {serviceLines.map(({ line, no }) => <ServiceRow key={line.key} work={work} line={line} no={no} asked={asked} />)}
          <MixedTotals work={work} />
        </div>
      )}
    </>
  )
}

/** A quantity with «−» and «+»; what is typed stays as typed until the field is left. */
export function Quantity({ value, label, invalid, onChange, testId, from = "0", onLeave, wide = false }: {
  value: string; label: string; invalid: boolean; onChange: (value: string) => void; testId: string
  /** What «−» and «+» count from while nothing is typed; the empty field shows «?». */
  from?: string; onLeave?: () => void; wide?: boolean
}) {
  const t = useTranslations("erpWork.steps")
  const [typing, setTyping] = useState(false)
  /** The press that brought the person here chooses the whole number: what is typed next takes its place. */
  const arriving = useRef(false)
  const field = useRef<HTMLInputElement>(null)
  // The figure shown («100,5») gives way to the one written («100,500») as the person arrives, and a new value drops the
  // choice made on arrival: reached by Tab, «90.5» was added to the old number instead of taking its place.
  useLayoutEffect(() => { if (typing) field.current?.select() }, [typing])
  const number = readNumber(value)
  const step = (by: 1 | -1) => {
    const next = toUnits(number ?? from, SCALE.quantity) + BigInt(by) * 1000n
    onChange(plainQuantity(fromUnits(next > 0n ? next : 0n, SCALE.quantity)))
  }
  const button = "grid size-11 shrink-0 place-items-center hover:bg-primary/10 hover:text-orange-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:hover:text-orange-300"
  return (
    <span className={cn("items-center overflow-hidden rounded-xl border bg-card", wide ? "flex" : "inline-flex", invalid && "border-destructive")}>
      <button type="button" className={button} onClick={() => step(-1)} title={t("less")} aria-label={`${label}: ${t("less")}`} data-testid={`${testId}-less`}><Minus className="size-4" aria-hidden /></button>
      <input ref={field} value={typing || number === null ? value : plainQuantity(number)} inputMode="decimal" aria-label={label} onFocus={() => { setTyping(true); arriving.current = true }} onBlur={() => { setTyping(false); arriving.current = false; onLeave?.() }}
        onMouseUp={(event) => { if (arriving.current) { event.preventDefault(); event.currentTarget.select() } arriving.current = false }}
        onChange={(event) => onChange(event.target.value)} placeholder={onLeave ? "?" : undefined} className={cn("h-11 bg-transparent text-center text-lg font-bold tabular-nums focus:bg-primary/8 focus:outline-none", wide ? "w-full min-w-0 flex-1" : "w-20")} data-testid={testId} autoComplete="off" />
      <button type="button" className={button} onClick={() => step(1)} title={t("more")} aria-label={`${label}: ${t("more")}`} data-testid={`${testId}-more`}><Plus className="size-4" aria-hidden /></button>
    </span>
  )
}

function GoodsLine({ work, line, no, asked, held, missing, last, bought, price, kindName }: { work: DocumentWork; line: FormLine; no: number; asked: boolean; held: string | undefined; missing: bigint; /** The price of the last purchase of what was found. */ last?: string; /** Of a sale: what the goods were bought for, for whoever sees it, and what they cost this customer. */ bought?: string; price?: string; kindName: string }) {
  const t = useTranslations("erpWork.steps")
  const words = useTranslations("erpDocuments")
  const { lineForm, figures, changeLine, removeLine, shownProblem } = work
  const vat = lineForm === "vat"
  const priced = vat || lineForm === "price"
  const one = figures[no - 1]
  const ok = one && !("problem" in one) ? one : null
  const problem = one && "problem" in one ? one.problem : null
  const say = asked || shownProblem?.line === no
  const needsPrice = work.withoutPrice(line)
  return (
    <div className={cn("grid grid-cols-[2.5rem_minmax(0,1fr)_2.5rem] items-center gap-x-3 gap-y-2 border-t py-3 first-of-type:border-t-0", priced ? "@[40rem]:grid-cols-[2.5rem_minmax(0,1fr)_auto_auto_7rem_2.5rem]" : "@[40rem]:grid-cols-[2.5rem_minmax(0,1fr)_auto_2.5rem]", missing > 0n && "rounded-2xl border-t-0 bg-destructive/8 px-3")} data-item={line.itemId} data-line={no}>
      <Badge name={line.itemName || "?"} size="sm" />
      <div className="min-w-0">
        <p className="break-words font-bold leading-snug">{line.itemName}</p>
        <p className="text-sm leading-snug text-muted-foreground">{[line.unit, !vat || work.currency ? "" : line.vatRate === "none" ? words("rates.none") : `${words("lines.vat")} ${words(`rates.${line.vatRate}`)}`].filter(Boolean).join(" · ")}</p>
      </div>
      <div className="col-start-2 @[40rem]:col-start-3">
        <Quantity value={line.quantity} label={`${words("lines.quantity")}: ${line.itemName}`} invalid={say && problem === "quantity"} onChange={(quantity) => changeLine(line.key, { quantity })} testId={`line-quantity-${no}`} />
      </div>
      {priced && (
        <>
          <label className="col-start-2 flex items-center gap-2 text-sm text-muted-foreground @[40rem]:col-start-4">
            <span className="@[40rem]:sr-only">{t("price")}</span>
            <span className="text-foreground/60 @max-[40rem]:hidden" aria-hidden>×</span>
            <Input value={line.price} inputMode="decimal" onChange={(event) => changeLine(line.key, { price: event.target.value })} onBlur={() => ok && line.price.trim() && changeLine(line.key, { price: shown(ok.price, SCALE.price) })}
              aria-label={`${t("price")}: ${line.itemName}`} placeholder={t("price")} className={cn("h-11 w-24 rounded-xl text-right text-base tabular-nums text-foreground", say && (problem === "price" || needsPrice) && PROBLEM_FIELD)} data-testid={`line-price-${no}`} autoComplete="off" />
            <span>{work.currency ? signOf(work.currency.code) : "₼"}</span>
          </label>
          <p className={cn("col-start-2 font-bold tabular-nums @[40rem]:col-start-5 @[40rem]:text-right", !vat && !line.price.trim() && "@max-[40rem]:hidden")} data-testid={`line-total-${no}`}>{ok && (vat || /[1-9]/.test(ok.amount)) ? work.currency ? sumIn(ok.amount, work.currency.code) : `${shown(ok.amount, SCALE.money)} ₼` : "—"}</p>
        </>
      )}
      <Button size="icon" variant="ghost" className={cn("col-start-3 row-start-1 size-10 text-muted-foreground", priced ? "@[40rem]:col-start-6" : "@[40rem]:col-start-4")} onClick={() => removeLine(line.key)} title={words("lines.remove")} data-testid={`line-remove-${no}`}><X className="size-5" aria-hidden /><span className="sr-only">{words("lines.remove")}</span></Button>
      {missing > 0n && held !== undefined && (
        <p className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm font-semibold text-red-700 dark:text-red-300" role="alert" data-testid={`line-short-${no}`}>
          {t("short", { there: plainQuantity(held.startsWith("-") ? "0" : held), missing: plainQuantity(fromUnits(missing, SCALE.quantity)), unit: line.unit })}
          {/[1-9]/.test(held) && !held.startsWith("-") && <Button size="sm" variant="outline" onClick={() => changeLine(line.key, { quantity: plainQuantity(held) })} data-testid={`line-take-there-${no}`}>{t("takeThere", { there: plainQuantity(held) })}</Button>}
        </p>
      )}
      <LineAtLoss work={work} line={line} no={no} bought={bought} price={price} kindName={kindName} />
      {lineForm === "price" && (last || (needsPrice && say)) && (
        <div className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm @[40rem]:col-start-2" data-testid={`line-last-price-${no}`}>
          {needsPrice && say && <FieldProblem text={words("problems.priceNeeded")} testId={`problem-priceNeeded-${no}`} />}
          {last && <span className="text-muted-foreground">{t("lastPrice", { price: shown(last, SCALE.price) })}</span>}
          {last && !line.price.trim() && <Button size="sm" variant="outline" className="min-h-9 border-primary/60 text-orange-800 dark:text-orange-300" onClick={() => changeLine(line.key, { price: shown(last, SCALE.price) })} data-testid={`line-take-last-${no}`}>{t("takeLast", { price: shown(last, SCALE.price) })}</Button>}
        </div>
      )}
      {say && (problem || !line.itemId) && <div className="col-span-full"><FieldProblem text={words(`problems.${line.itemId ? problem! : "itemId"}`)} testId={`problem-${line.itemId ? problem : "itemId"}-${no}`} /></div>}
    </div>
  )
}

/** Everything said as text with «Dəyiş» beside it; what only the accountant needs stands in one line. */
export function CheckStep({ work, onGo }: { work: DocumentWork; onGo: (step: Step) => void }) {
  const t = useTranslations("erpWork.steps")
  const kindWords = useTranslations(`erpWork.kinds.${work.kind as SteppedKind}`)
  const words = useTranslations("erpDocuments")
  const { kind, card, form, entities, warehouses, change, has, isProblem, lineForm } = work
  const [numberOpen, setNumberOpen] = useState(false)
  const [more, setMore] = useState(false)
  const contract = useDocumentContract(work)
  const problem = isProblem("incomingNumber")
  if (!form) return null
  const fact = (name: string, value: React.ReactNode, onChange?: () => void, testId?: string) => (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5" data-testid={testId}>
      <dt className="w-36 shrink-0 text-muted-foreground max-sm:w-full max-sm:text-sm">{name}</dt>
      <dd className="m-0 min-w-0 flex-1 break-words font-semibold">{value}</dd>
      {onChange && <Button variant="ghost" size="sm" className="min-h-10 text-sm text-orange-800 dark:text-orange-300" onClick={onChange}>{t("change")}</Button>}
    </div>
  )
  const listed = (lines: readonly FormLine[]) => lines.slice(0, 5).map((line) => <span key={line.key} className="block">{line.itemName}, {readNumber(line.quantity) ? plainQuantity(readNumber(line.quantity)!) : line.quantity} {line.unit}{placeOf(line) && <span className="font-normal text-muted-foreground"> · {placeOf(line)}</span>}</span>)
    .concat(lines.length > 5 ? [<span key="more" className="block font-normal text-muted-foreground">{t("andMore", { count: lines.length - 5 })}</span>] : [])
  /** Where the cost of a service beside the goods goes, said once more before it is posted. */
  const placeOf = (line: FormLine) => (kind !== "receipt" || !work.mixed || !line.service ? "" : line.intoPrice ? t("intoPrice") : line.costAccount ? [line.costAccount, work.taken.costs?.accounts.find((one) => one.code === line.costAccount)?.name].filter(Boolean).join(" ") : "")
  const given = work.mixed ? form.lines.filter((line) => line.service) : [], goods = given.length ? form.lines.filter((line) => !line.service) : form.lines
  const organization = entities.find((one) => one.id === form.legalEntityId)?.name ?? ""
  const warehouse = warehouses.find((one) => one.id === form.warehouseId)?.name ?? card?.warehouseName ?? ""
  const toWarehouse = warehouses.find((one) => one.id === form.toWarehouseId)?.name ?? card?.toWarehouseName ?? ""
  const reason = asksReason(kind) ? form[REASON_FIELD[kind]].trim() : ""
  return (
    <>
      <Question>{t("right")}</Question>
      <dl className="divide-y" data-testid="document-facts">
        {has("counterparty") && fact(kindWords("step.who"), form.counterpartyName || <Missing text={t("notWritten")} />, () => onGo("who"), "fact-counterparty")}
        {has("contract") && fact(words("head.contract"), contract || <Missing text={t("notWritten")} />, () => onGo("who"), "fact-contract")}
        {has("toWarehouse") ? fact(kindWords("step.who"), `${warehouse} → ${toWarehouse}`, () => onGo("who"), "fact-way") : has("warehouse") && fact(words("head.warehouse"), form.withoutWarehouse ? t("noWarehouseNeeded") : warehouse, () => onGo("who"), "fact-warehouse")}
        {asksReason(kind) && (reason || !card?.stocktaking) && fact(t("reason"), reason || <Missing text={t("notWritten")} />, () => onGo("who"), "fact-reason")}
        {has("inventory") && card?.stocktaking && fact(words("head.inventory"), words("numberOfDate", { number: card.stocktaking.number, date: documentDateText(card.stocktaking.date) }))}
        {entities.length > 1 && fact(words("head.organization"), organization, () => onGo("who"))}
        {goods.length > 0 && fact(t(work.services ? "services" : "goods"), listed(goods), () => onGo("goods"), "fact-goods")}
        {given.length > 0 && fact(t("services"), listed(given), () => onGo("goods"), "fact-services")}
        {has("incoming") && !work.currency && (numberOpen || problem ? (
          <div className="py-3" data-testid="fact-eqaime"><div className="grid gap-4 @[34rem]:grid-cols-2"><HeadFields work={work} only={["incoming"]} plain /></div></div>
        ) : fact(t("eqaime"), form.incomingNumber || <Missing text={t("later")} />, () => setNumberOpen(true), "fact-eqaime"))}
        <DueFact work={work} />
        <AdvanceFact work={work} />
        {work.currency && (
          <div className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3" data-testid="fact-rate"><dt className="w-36 shrink-0 text-muted-foreground max-sm:w-full max-sm:text-sm">{t("rate")}</dt><dd className="m-0 min-w-0 flex-1"><RateField work={work} /></dd>
            <p className="w-full text-sm leading-snug text-muted-foreground" data-testid="no-vat-here">{t("vatAtCustoms")}</p></div>
        )}
        {lineForm === "vat" && !work.currency && !work.vatFree && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <dt className="w-36 shrink-0 text-muted-foreground max-sm:w-full max-sm:text-sm">{words("lines.vat")}</dt>
            <dd className="m-0 flex flex-wrap gap-2">{PRICE_MODES.map((mode) => <Pill key={mode} on={form.priceMode === mode} onPress={() => change({ priceMode: mode })} testId={`price-mode-${mode}`}>{t(`vat.${mode}`)}</Pill>)}</dd>
            <p className="w-full text-sm leading-snug text-muted-foreground" data-testid="vat-means">{t(work.services ? "vatOfService" : kind === "receipt" ? "vatOfReceipt" : "vatOfSale")}</p>
          </div>
        )}
        {lineForm === "vat" && !work.currency && <VatOfCompany work={work} />}
      </dl>
      {work.currency && <InManats sum={work.totals.total} code={work.currency.code} manats={work.currency.manats} testId="receipt-in-manats" />}
      <OwnAccount work={work} />
      <div className="mt-5 rounded-2xl border">
        <button type="button" aria-expanded={more} onClick={() => setMore((open) => !open)} className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl px-4 text-left font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="for-accountant">
          {t("forAccountant")} <ChevronDown className={cn("size-5 shrink-0 text-muted-foreground transition-transform", more && "rotate-180")} aria-hidden />
        </button>
        {more && (
          <div className="space-y-4 px-4 pb-4 pt-1" data-testid="accountant-fields">
            <div className="grid gap-4 @[34rem]:grid-cols-2"><HeadFields work={work} only={["number", "date", "organization", "bank", "settlement", "inventory", "costAccounts"]} /></div>
            {(has("signed") || has("original")) && (
              <label className="flex w-fit items-center gap-2 text-sm">
                <input type="checkbox" checked={has("signed") ? form.signed : form.originalReceived} className="size-4" data-testid={has("signed") ? "document-signed" : "document-original"}
                  onChange={(event) => change(has("signed") ? { signed: event.target.checked } : { originalReceived: event.target.checked })} />
                {words(has("signed") ? "head.signed" : "head.originalReceived")}
              </label>
            )}
            {/* Where the comment is what the goods are taken for, it is asked in the first step. */}
            {!(asksReason(kind) && REASON_FIELD[kind] === "comment") && <div>
              <Label htmlFor="document-comment">{words("head.comment")}</Label>
              <Textarea id="document-comment" value={form.comment} maxLength={DOCUMENT_LIMITS.comment} onChange={(event) => change({ comment: event.target.value })} className="mt-1.5" rows={2} data-testid="document-comment" />
            </div>}
            <p className="text-sm text-muted-foreground">{t(lineForm === "vat" ? "inSheet" : "inSheetAccounts")}</p>
          </div>
        )}
      </div>
    </>
  )
}
const Missing = ({ text }: { text: string }) => <span className="font-normal text-muted-foreground">{text}</span>

/** «Nömrəni yaz»: the number of the e-qaimə on a document that is already posted; nothing else of it changes (rule E-06). */
export function EqaimeNumber({ work, onDone }: { work: DocumentWork; onDone: () => void }) {
  const t = useTranslations("erpWork.text")
  const words = useTranslations("erpDocuments")
  const { form, busy, write } = work
  const [asked, setAsked] = useState(false)
  if (!form) return null
  const wrong = asked && !incomingNumberOf(form.incomingNumber)
  const save = async () => {
    setAsked(true)
    // An empty number may be written in the form of a document; here it is what the person came for.
    if (incomingNumberOf(form.incomingNumber) && (await write("write"))) onDone()
  }
  return (
    <form className="@container space-y-3" onSubmit={(event) => { event.preventDefault(); void save() }} data-testid="eqaime-form">
      <div className="grid gap-4 @[34rem]:grid-cols-2"><HeadFields work={work} only={["incoming"]} plain /></div>
      {wrong && <FieldProblem text={words("problems.incomingNumber")} testId="problem-eqaime" />}
      <Button type="submit" className="min-h-11" disabled={busy} data-testid="eqaime-save">{t("saveNumber")}</Button>
    </form>
  )
}
