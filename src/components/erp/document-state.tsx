"use client"

/**
 * What a document of the books knows and does, apart from how it is drawn: the form as it is typed, its figures, the
 * first thing that keeps it from being written, «Записать», «Провести», «Отменить проведение», «Создать на основании»,
 * the fillings (cards 014–019). Two looks stand on it: the accountant's sheet with every field and column
 * (`document-frame.tsx`) and the three steps of who works with the goods (`document-steps.tsx`). A rule of a document
 * is written here once, never in a look.
 */
import { carriesCost } from "@/lib/erp/cost-layers"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { FieldProblem } from "@/components/contracts/field-problem"
import { advancesBody, useAhead } from "@/components/erp/document-advances"
import { useAccountsShown, useTakenAccounts } from "@/components/erp/document-accounts"
import { readKeptRefusal, type KeptRefusal } from "@/components/erp/kept-refusal"
import { ErpError, useErpProblem, warehouseRequest } from "@/components/erp/request"
import type { Filling } from "@/components/erp/fill-menu"
import { exemptOn, type VatHistory } from "@/lib/erp/accounting-settings"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import { accountInCurrency, inManats, isForeign, readRate, shortRate, type RateRow } from "@/lib/erp/currency"
import { documentTotals, formatFigure, fromUnits, lineFigures, partOf, readNumber, SCALE, sumCameFirst, toUnits, type LineFigures, type PriceMode, type VatRate } from "@/lib/erp/document-math"
import type { BillGlance } from "@/lib/erp/bills-store"
import { DOCUMENT_PAGES, figuresOf, incomingNumberOf, isServices, LINE_FORM, MIXED_KINDS, onlyServices, type DocumentCommand, type DocumentKind, type Operation } from "@/lib/erp/documents"
import type { AdvanceMode } from "@/lib/erp/advance-offset"
import { contractKindOf, usualContract, type Contract } from "@/lib/erp/contracts"
import { addDays } from "@/lib/erp/payment-terms"
import type { DocumentCard } from "@/lib/erp/documents-store"
import type { FilledLine, InvoiceGlance, LeftLine } from "@/lib/erp/sale-invoice"
import type { OpeningLine } from "@/lib/erp/opening-stock"
import { plainQuantity } from "@/lib/erp/warehouse-work"

export interface Entity { id: string; name: string; bankAccount?: string; /** When it paid no VAT, by month: said of those that ever paid none (card 047m). */ vat?: VatHistory }
export interface FormLine {
  key: string; itemId: string; itemName: string; unit: string; quantity: string; price: string; vatRate: VatRate
  /** «Склад» and «Стоимость» of a line of the opening stock (rule A-81). */
  warehouseId: string; warehouseName: string; cost: string
  /** «Кол-во учет» of a stocktaking's line, as the books say it; "" — not read yet (rule B-432). */
  accounted: string
  /** «Счёт учёта» that keeps the lines of one item of a stocktaking apart (rule B-435); "" — the rule of the day. */
  account: string
  /** «Счёт затрат» of a line of «Требование-накладная» (rule A-46a); "" — the program's own. */
  costAccount: string; costItemId: string
  /** A service: it moves nothing (card 047p); of a receipt of goods — its cost lies in the price of the goods beside it (rule B-907). */
  service: boolean; intoPrice: boolean
  /** The sum an e-qaimə has for this quantity: it stands to the kopeck and goes with the quantity until a price is typed (rule E-12b). */
  exact?: { quantity: string; amount: string }
}
/** The line as its figures are counted: with the sum that came first, where there is one. */
export const lineEntry = (line: FormLine) => {
  const typed = line.exact ? readNumber(line.quantity) : null
  return line.exact && typed && !typed.startsWith("-") ? { ...line, amount: partOf(line.exact.amount, line.exact.quantity, typed) } : line
}
export interface Form {
  legalEntityId: string; date: string; priceMode: PriceMode; comment: string; lines: FormLine[]
  operation: Operation | null; counterpartyId: string; counterpartyName: string; contractId: string; warehouseId: string
  incomingNumber: string; incomingDate: string; invoiceId: string; basis: string; costAccountsInLines: boolean; costAccount: string; costItemId: string
  toWarehouseId: string; responsible: string; stocktakingId: string; signed: boolean; originalReceived: boolean
  /** «Срок оплаты» a person named; "" — the program's own, which goes with the date (rule A-28). */
  dueDate: string
  /** «Способ зачёта аванса» and — «По документу» — how much of each payment, as it is typed (rule R-02). */
  advanceMode: AdvanceMode; advances: Record<string, string>
  /** The rate a person wrote for a receipt in currency (card 047j); null — the one of the Central Bank. */
  ownRate: string | null
  /** «Anbar lazım deyil»: a sale of services alone (rule B-905). */
  withoutWarehouse: boolean
  /** «ƏDV qiymətə daxil et» of a receipt; `vatLeft` — the day was changed, and the program took the tick off, as it does (rule A-13a). */
  vatInCost: boolean; vatLeft?: boolean
}
/** A contract that is being written in the document itself: it becomes one when the person goes on (rule A-59). */
export interface NewContract { how: "with" | "without"; number: string; date: string; validTo: string }
/** The fields of a document's own head, in the order the program shows them. */
export type HeadField = "operation" | "incoming" | "counterparty" | "contract" | "invoice" | "warehouse" | "bank" | "settlement"
  | "inventory" | "priceKind" | "costAccounts" | "basis" | "toWarehouse" | "responsible" | "signed" | "original"
/** The accounts of a line (rules B-403, B-413): put by the program from the rules of the day (card 023). */
export type AccountColumn = "account" | "vatAccount" | "incomeAccount" | "costAccount" | "senderAccount" | "recipientAccount"
  // The value of a stocktaking's line comes with them (rules B-432, B-435).
  | "countPrice" | "factAmount" | "accountedAmount"
/** The columns that name an account: the ones «Счета учёта в документах» shows and hides. */
const ACCOUNTS_OF_BOOKS: readonly AccountColumn[] = ["account", "vatAccount", "incomeAccount", "senderAccount", "recipientAccount"]
export const ACCOUNT_CELL: Record<AccountColumn, string> = {
  account: "account", vatAccount: "vat-account", incomeAccount: "income-account", costAccount: "cost-account", senderAccount: "sender-account", recipientAccount: "recipient-account",
  countPrice: "count-price", factAmount: "fact-amount", accountedAmount: "accounted-amount",
}
/** The fields a document must have to be posted: said at their place before anything is sent. */
const POSTING_NEEDS: readonly { field: HeadField; id: "counterpartyId" | "warehouseId" | "toWarehouseId" }[] = [
  { field: "counterparty", id: "counterpartyId" }, { field: "warehouse", id: "warehouseId" }, { field: "toWarehouse", id: "toWarehouseId" },
]
export const pressKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `press-${Date.now()}-${Math.random().toString(36).slice(2)}`)

let keys = 0
const nextKey = () => `line-${++keys}`
/** «15.25» as the screen shows it: «15,25» (rule A-69). */
export const shown = (decimal: string, scale: number) => formatFigure(decimal, scale)

const toForm = (card: DocumentCard): Form => ({
  legalEntityId: card.legalEntityId, date: card.date, priceMode: card.priceMode, comment: card.comment,
  operation: card.operation ?? null, counterpartyId: card.counterpartyId ?? "", counterpartyName: card.counterpartyName ?? "", contractId: card.contractId ?? "",
  warehouseId: card.warehouseId ?? "", withoutWarehouse: card.kind === "sale" && !card.warehouseId && onlyServices(card.kind, card.lines), incomingNumber: card.incomingNumber ?? "", incomingDate: card.incomingDate ?? "",
  invoiceId: card.invoiceId ?? "", basis: card.basis ?? "", costAccountsInLines: card.costAccountsInLines === true, costAccount: card.costAccount ?? "", costItemId: card.costItemId ?? "",
  toWarehouseId: card.toWarehouseId ?? "", responsible: card.responsible ?? "", stocktakingId: card.stocktaking?.id ?? "",
  signed: card.signed === true, originalReceived: card.originalReceived === true, vatInCost: card.vatInCost === true, dueDate: card.dueByHand ? card.dueDate ?? "" : "", ownRate: card.rateByHand && isForeign(card.currency) ? shortRate(card.rate).replace(".", ",") : null,
  advanceMode: card.advanceMode ?? "auto", advances: card.advanceMode === "document" ? Object.fromEntries((card.advances ?? []).map((one) => [one.documentId, shown(one.amount, SCALE.money)])) : {},
  lines: card.lines.map((line) => ({
    key: nextKey(), itemId: line.itemId, itemName: line.itemName, unit: line.unit,
    quantity: shown(line.quantity, SCALE.quantity), price: optionalFigure(card.kind, "price", line.currencyPrice ?? line.price), vatRate: line.vatRate,
    warehouseId: line.warehouseId ?? "", warehouseName: line.warehouseName ?? "", cost: optionalFigure(card.kind, "cost", line.amount),
    accounted: line.accounted ?? "", account: line.account ?? "", costAccount: line.costAccount ?? "", costItemId: line.costItemId ?? "", service: line.service === true, intoPrice: line.intoPrice === true,
    ...(LINE_FORM[card.kind] === "vat" && card.sums !== false && line.currencyPrice === undefined && sumCameFirst(line) ? { exact: { quantity: line.quantity, amount: line.amount } } : {}),
  })),
})
/** A price or a cost that may be left empty is shown empty when it is nothing. */
function optionalFigure(kind: DocumentKind, field: "price" | "cost", value: string): string {
  if (field === "cost" && LINE_FORM[kind] !== "cost") return ""
  const nothing = !/[1-9]/.test(value)
  return nothing && LINE_FORM[kind] !== "vat" ? "" : shown(value, field === "price" ? SCALE.price : SCALE.money)
}
const NEW_LINE = { price: "", vatRate: "18" as VatRate, warehouseId: "", warehouseName: "", cost: "", accounted: "", account: "", costAccount: "", costItemId: "", service: false, intoPrice: false }

/** The lines an invoice gives, as the form holds them. */
const filledLines = (lines: readonly (FilledLine & { amount?: string })[]): FormLine[] => lines.map((line) => ({
  ...NEW_LINE, key: nextKey(), itemId: line.itemId, itemName: line.itemName, unit: line.unit,
  quantity: shown(line.quantity, SCALE.quantity), price: shown(line.price, SCALE.price), vatRate: line.vatRate, service: line.service === true,
  ...(line.amount ? { exact: { quantity: line.quantity, amount: line.amount } } : {}),
}))

/** An item as a line takes it; `price` — the price of its card for this kind of document (rule B-205), empty where there is none. */
export interface FoundItem { id: string; name: string; unit: string; vatRate: VatRate | null; price?: string; /** Found in the list of items: a service is told by its kind. */ erpKind?: string | null; service?: boolean }
const isService = (item: FoundItem) => item.service === true || item.erpKind === "services"
export const linePrice = (item: { price?: string }) => (item.price ? shown(item.price, SCALE.price) : "")

/** What «Подбор» shows of an item: with what is on the document's warehouse. */
export interface Pickable extends FoundItem { stock: string }

/** Of a contract in another currency the prices are other numbers: the ones that stood go (card 047j). */
function inCurrencyOf(form: Form, contracts: readonly Contract[] | null, contractId: string): Partial<Form> {
  const of = (id: string) => contracts?.find((one) => one.id === id)?.currency ?? BOOKS_CURRENCY
  return of(contractId) === of(form.contractId) ? {} : { ownRate: null, lines: form.lines.map((line) => ({ ...line, price: "", exact: undefined })) }
}

/** The day of the document is closed for this person (card 047): up to when, and whether they are the one who opens months. */
export interface ClosedDay { until: string; mayOpen: boolean }
export interface DocumentSource {
  kind: DocumentKind
  /** null — a new one: it gets its number when it is first written. */
  id: string | null
  back: { href: string; label: string }
  /** The address of a written document, so the page moves to it. */
  pathOf?: (id: string) => string
  /** The fields of the document's own head (card 015 on). */
  fields?: readonly HeadField[]
  accounts?: readonly AccountColumn[]
  /** Told before the page moves to the document's own address. */
  onPosted?: (id: string) => void
  /** The incoming e-qaimə a new receipt is made from (card 024a). */
  eqaimeId?: string
}

export function useDocument({ kind, id, back, pathOf, fields = [], accounts = [], onPosted, eqaimeId }: DocumentSource) {
  const t = useTranslations("erpDocuments")
  const problemText = useErpProblem()
  const router = useRouter()
  const [card, setCard] = useState<DocumentCard | null>(null)
  const [entities, setEntities] = useState<Entity[]>([])
  const [commands, setCommands] = useState<DocumentCommand[]>([])
  const [form, setForm] = useState<Form | null>(null)
  const [tried, setTried] = useState(false)
  const [triedPosting, setTriedPosting] = useState(false)
  const [failed, setFailed] = useState("")
  const [kept, setKept] = useState<KeptRefusal | null>(null)
  const [lineProblem, setLineProblem] = useState<{ line: number; field: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [warehouses, setWarehouses] = useState<(Entity & { responsible?: string | null })[]>([])
  const [invoice, setInvoice] = useState<InvoiceGlance | null>(null)
  const [invoicesOpen, setInvoicesOpen] = useState(false)
  /** The lines of the invoice this document does not take, said until the page is left. */
  const [left, setLeft] = useState<LeftLine[]>([])
  /** «Создать на основании» of a CRM invoice opens the new sale with it in the address. */
  const params = useSearchParams()
  const fromInvoice = params.get("invoice") ?? ""
  /** A card of a warehouse or of a company opens the new document with itself in the address. */
  const fromPlace = params.get("warehouse") ?? ""
  const fromParty = params.get("counterparty") ?? ""
  /** «Услуги (акт)» of a supplier, and the CRM's bill they are received by (card 036, rule CH-09). */
  const asksServices = kind === "receipt" && !id && params.get("operation") === "services"
  const fromBill = asksServices ? params.get("bill") ?? "" : ""
  const base = `/documents/${kind}`
  /** The version of the document as it was last written, and the quiet writing that is on its way (`keep`). */
  const version = useRef<string | null>(null)
  const keeping = useRef<Promise<boolean> | null>(null)
  const services = isServices(kind, form?.operation ?? null)
  /** Goods and services may stand in it together (card 047p). */
  const mixed = MIXED_KINDS.includes(kind) && !services
  const withServices = mixed && Boolean(form?.lines.some((line) => line.service))
  // A service comes to no warehouse.
  const has = (field: HeadField) => fields.includes(field) && !(services && field === "warehouse")
  /** The supplier's bill the document was made from. */
  const [bill, setBill] = useState<BillGlance | null>(null)
  /** false — this person's profile shows no sums: the answer has none, the lines ask for a quantity alone (lib/erp/access.ts). */
  const [sums, setSums] = useState(true)
  /** Whether this person sees the accounts of the document (rule A-46). */
  const [accountsOpen, setAccountsOpen] = useState(true)
  /** The day the cost is kept from (rule B-112). */
  const [costFrom, setCostFrom] = useState<string | null>(null)
  /** Days a debt of this document may wait by the general setting (rule A-28); null — it opens none. */
  const [dueDays, setDueDays] = useState<number | null>(null)
  /** «Договор»: those of this counterparty with this organization; null — not read yet, and the server chooses by itself. */
  const [contracts, setContracts] = useState<Contract[] | null>(null)
  const [newContract, setNewContract] = useState<NewContract | null>(null)
  const lineForm = sums || LINE_FORM[kind] === "count" || LINE_FORM[kind] === "cost" ? LINE_FORM[kind] : "quantity"
  /** The opening stock names a warehouse in each line, the program's column «Hesab» standing first (rule A-81). */
  const byWarehouse = lineForm === "cost"
  const counting = lineForm === "count"
  /** «Цена» stands in a new line by itself (rules B-205, B-444a). */
  const offersPrice = lineForm === "vat" || lineForm === "price"

  const [closed, setClosed] = useState<ClosedDay | null>(null)
  const take = useCallback((next: DocumentCard) => {
    version.current = next.updatedAt
    setCard(next)
    setCommands(next.commands)
    setForm((before) => {
      const read = toForm(next)
      // A document written before contracts were asked comes back without one: the one that stood by itself stays.
      const same = before?.legalEntityId === read.legalEntityId && before?.counterpartyId === read.counterpartyId
      return before && same && !read.contractId ? { ...read, contractId: before.contractId } : read
    })
    setInvoice(next.invoice ?? null)
    setBill(next.bill ?? null)
    setSums(next.sums !== false)
    setAccountsOpen(next.accountsOpen !== false)
    setCostFrom(next.costFrom ?? null)
    setDueDays(next.dueDays ?? null)
  }, [])
  const load = useCallback(async () => {
    try {
      if (!id) {
        const answer = await warehouseRequest<{ document: {
          legalEntityId: string | null; date: string; priceMode: PriceMode; warehouseId?: string | null; operation?: Operation | null; commands: DocumentCommand[]
          counterpartyId?: string | null; counterpartyName?: string; invoice?: InvoiceGlance | null; lines?: (FilledLine & { amount?: string })[]; left?: LeftLine[]
          responsible?: string; incomingNumber?: string; incomingDate?: string | null; costFrom?: string | null; dueDays?: number | null; bill?: BillGlance | null
        }; legalEntities: Entity[]; invoicesOpen?: boolean; sums?: boolean; accountsOpen?: boolean }>(`${base}/new${eqaimeId ? `?eqaime=${encodeURIComponent(eqaimeId)}` : fromInvoice ? `?invoice=${encodeURIComponent(fromInvoice)}` : asksServices ? `?operation=services${fromBill ? `&bill=${encodeURIComponent(fromBill)}` : ""}` : ""}`)
        const party = fromParty && !answer.document.counterpartyId && fields.includes("counterparty")
          ? await warehouseRequest<{ counterparty: { id: string; name: string } }>(`/counterparties/${encodeURIComponent(fromParty)}`).then(({ counterparty }) => counterparty).catch(() => null)
          : null
        setEntities(answer.legalEntities)
        setCommands(answer.document.commands)
        setForm({
          legalEntityId: answer.document.legalEntityId ?? "", date: answer.document.date, priceMode: answer.document.priceMode, comment: "", lines: filledLines(answer.document.lines ?? []),
          operation: answer.document.operation ?? null, counterpartyId: answer.document.counterpartyId ?? party?.id ?? "", counterpartyName: answer.document.counterpartyName ?? party?.name ?? "", contractId: "",
          withoutWarehouse: false, warehouseId: fromPlace || (answer.document.warehouseId ?? ""), incomingNumber: answer.document.incomingNumber ?? "", incomingDate: answer.document.incomingDate ?? "", invoiceId: answer.document.invoice?.id ?? "",
          basis: "", costAccountsInLines: false, costAccount: "", costItemId: "", toWarehouseId: "", responsible: answer.document.responsible ?? "", stocktakingId: "", signed: false, originalReceived: false, /** The supplier has said the day on the bill itself. */ dueDate: answer.document.bill?.dueDate ?? "", vatInCost: kind === "receipt" && exemptOn(answer.legalEntities.find((one) => one.id === answer.document.legalEntityId)?.vat, answer.document.date), advanceMode: "auto", advances: {}, ownRate: null,
        })
        setInvoice(answer.document.invoice ?? null)
        setBill(answer.document.bill ?? null)
        setLeft(answer.document.left ?? [])
        setSums(answer.sums !== false)
        setAccountsOpen(answer.accountsOpen !== false)
        setCostFrom(answer.document.costFrom ?? null)
        setDueDays(answer.document.dueDays ?? null)
        setInvoicesOpen(answer.invoicesOpen === true)
      } else {
        const answer = await warehouseRequest<{ document: DocumentCard; legalEntities: Entity[]; invoicesOpen?: boolean; closed?: ClosedDay | null }>(`${base}/${id}`)
        setEntities(answer.legalEntities)
        setInvoicesOpen(answer.invoicesOpen === true)
        setClosed(answer.closed ?? null)
        take(answer.document)
      }
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the head's fields do not change on a page
  }, [asksServices, base, eqaimeId, fromBill, fromInvoice, fromParty, fromPlace, id, problemText, take])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!has("warehouse") && !byWarehouse) return
    let live = true
    warehouseRequest<{ warehouses: (Entity & { responsible: string | null })[] }>("/warehouses")
      .then((answer) => { if (live) setWarehouses(answer.warehouses.map(({ id: one, name, responsible }) => ({ id: one, name, responsible }))) })
      .catch(() => { if (live) setWarehouses([]) })
    return () => { live = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the head's fields do not change on a page
  }, [])

  const { legalEntityId: ofEntity = "", counterpartyId: ofParty = "" } = form ?? {}
  const contractKind = has("contract") ? contractKindOf(kind) : null
  useEffect(() => {
    setContracts(null)
    setNewContract(null)
    if (!contractKind || !ofEntity || !ofParty) return
    let live = true
    warehouseRequest<{ contracts: Contract[] }>(`/contracts?${new URLSearchParams({ kind: contractKind, organization: ofEntity, counterparty: ofParty }).toString()}`)
      .then(({ contracts: found }) => {
        if (!live) return
        setContracts(found)
        // The one that stands stays; otherwise the only open one stands by itself (rule A-59).
        setForm((before) => {
          if (!before) return before
          const contractId = found.some((one) => one.id === before.contractId) ? before.contractId : usualContract(found)?.id ?? ""
          return { ...before, ...(contractId === before.contractId ? {} : inCurrencyOf(before, found, contractId)), contractId }
        })
      })
      .catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [contractKind, ofEntity, ofParty, problemText])

  /** The currency of the contract a receipt stands on (card 047j, rule D-13.3): its prices are typed in it; null — manats. */
  const ofContract = kind !== "receipt" || !sums || !form ? null : contracts ? contracts.find((one) => one.id === form.contractId)?.currency : card?.contractId === form.contractId ? card?.currency : null
  const code = isForeign(ofContract) ? ofContract : null, day = form?.date.slice(0, 10) ?? ""
  const [ofDay, setOfDay] = useState<{ at: string; rate: Pick<RateRow, "rate" | "day" | "source"> | null } | null>(null)
  useEffect(() => {
    if (!code || !day) return
    let live = true
    warehouseRequest<{ rate: Pick<RateRow, "rate" | "day" | "source"> | null }>(`/currency-rate?${new URLSearchParams({ currency: code, day })}`).then(({ rate }) => { if (live) setOfDay({ at: `${code}|${day}`, rate }) }).catch(() => { if (live) setOfDay({ at: `${code}|${day}`, rate: null }) })
    return () => { live = false }
  }, [code, day])
  // In currency there is no VAT on the invoice: it is paid at the customs.
  const figures = useMemo(() => (form ? form.lines.map((line) => figuresOf(sums ? kind : "transfer", code ? { ...line, vatRate: "none" as const } : lineEntry(line), code ? "in_sum" : form.priceMode)) : []), [code, form, kind, sums])
  const totals = useMemo(() => documentTotals(figures.filter((one): one is LineFigures => !("problem" in one))), [figures])
  const bankRate = ofDay?.at === `${code}|${day}` ? ofDay.rate : null
  const rate = !code ? null : form?.ownRate != null ? readRate(form.ownRate) : bankRate?.rate ?? null
  const currency = code ? { code, rate, bank: bankRate, waits: ofDay?.at !== `${code}|${day}`, byHand: form?.ownRate != null, manats: rate ? inManats(totals.total, rate) : null } : null
  const editable = commands.includes("write")
  const marked = card?.state === "marked"
  const posted = card?.state === "posted"

  const vatOf = (legalEntityId: string) => entities.find((one) => one.id === legalEntityId)?.vat
  /** Its organization pays no VAT on the day of the document (rule A-13). */
  const exempt = Boolean(form && exemptOn(vatOf(form.legalEntityId), form.date))
  /** Nothing in it is with VAT, and nobody asks whether it is in the price. */
  const vatFree = kind === "sale" && exempt && Boolean(form?.lines.every((line) => line.vatRate === "none"))
  const rateOf = (item: FoundItem): VatRate => (kind === "sale" && exempt ? "none" : item.vatRate ?? "18")
  /** A new receipt of such an organization starts with the tick; any change of the day takes it off, and only a person puts it back (rule A-13a). */
  const vatAfter = (before: Form, patch: Partial<Form>): Partial<Form> => {
    if (kind !== "receipt" || patch.vatInCost !== undefined) return patch.vatInCost === undefined ? {} : { vatLeft: false }
    if (patch.date !== undefined && patch.date !== before.date && before.vatInCost) return { vatInCost: false, vatLeft: true }
    return !card && patch.legalEntityId !== undefined && patch.legalEntityId !== before.legalEntityId ? { vatInCost: exemptOn(vatOf(patch.legalEntityId), before.date), vatLeft: false } : {}
  }
  const change = (patch: Partial<Form>) => setForm((before) => {
    if (!before) return before
    // A contract is of one organization with one counterparty: another of them starts without it.
    const another = (["legalEntityId", "counterpartyId"] as const).some((field) => patch[field] !== undefined && patch[field] !== before[field])
    // Of another contract there are other payments: what was named among the first ones goes.
    const others = another || (patch.contractId !== undefined && patch.contractId !== before.contractId)
    return { ...before, ...(another ? { contractId: "" } : {}), ...(others ? { advances: {} } : {}), ...(patch.contractId === undefined || another ? {} : inCurrencyOf(before, contracts, patch.contractId)), ...vatAfter(before, patch), ...patch }
  })
  /** «Məsul şəxs» goes with the warehouse while it is the warehouse's own; a name written by hand stays. */
  const chooseWarehouse = (warehouseId: string) => setForm((before) => {
    if (!before) return before
    const inCharge = (one: string) => warehouses.find((warehouse) => warehouse.id === one)?.responsible ?? ""
    const own = has("responsible") && (!before.responsible.trim() || before.responsible === inCharge(before.warehouseId))
    return { ...before, warehouseId, withoutWarehouse: false, ...(own ? { responsible: inCharge(warehouseId) } : {}) }
  })
  /** An existing contract chosen, or a new one begun; what was begun for another choice goes. */
  const chooseContract = (contractId: string) => { setNewContract(null); change({ contractId }) }
  const beginContract = (how: NewContract["how"]) => { change({ contractId: "" }); setNewContract((before) => ({ number: "", date: "", validTo: "", ...before, how })) }
  const typeContract = (patch: Partial<NewContract>) => setNewContract((before) => before && ({ ...before, ...patch }))
  const changeLine = (key: string, patch: Partial<FormLine>) => setForm((before) => before && ({ ...before, lines: before.lines.map((line) => (line.key === key ? { ...line, ...(patch.price !== undefined || patch.itemId !== undefined ? { exact: undefined } : {}), ...patch } : line)) }))
  /** An item pressed on its card (the steps): a line with its price and one of it; the way in counts from there. */
  const addItem = (item: FoundItem, quantity = "1") => setForm((before) => before && ({ ...before, lines: [...before.lines, {
    ...NEW_LINE, key: nextKey(), itemId: item.id, itemName: item.name, unit: item.unit, quantity, price: offersPrice && !code ? linePrice(item) : "", vatRate: rateOf(item), service: isService(item),
  }] }))
  /** The item of a code that was read (card 047e, rule B-612): its own line grows, an empty line is filled, or a new one stands. */
  const addScanned = (item: FoundItem & { stock?: string }, times = 1) => setForm((before) => {
    if (!before) return before
    const lines = [...before.lines], own = lines.findIndex((line) => line.itemId === item.id), empty = lines.findIndex((line) => !line.itemId)
    if (own >= 0) lines[own] = { ...lines[own], quantity: plainQuantity(fromUnits(toUnits(readNumber(lines[own].quantity) ?? "0", SCALE.quantity) + BigInt(times) * 1000n, SCALE.quantity)) }
    else {
      const line = { ...NEW_LINE, key: empty >= 0 ? lines[empty].key : nextKey(), itemId: item.id, itemName: item.name, unit: item.unit, quantity: String(times), price: offersPrice && !code ? linePrice(item) : "", vatRate: rateOf(item), accounted: counting ? item.stock ?? "" : "" }
      lines.splice(empty >= 0 ? empty : lines.length, empty >= 0 ? 1 : 0, line)
    }
    return { ...before, lines }
  })
  const addLine = (service = false) => setForm((before) => before && ({ ...before, lines: [...before.lines, { ...NEW_LINE, key: nextKey(), itemId: "", itemName: "", unit: "", quantity: "1", service, warehouseId: byWarehouse ? before.lines.at(-1)?.warehouseId || before.warehouseId : "" }] }))
  /** What was counted of an item on the shelf (the simple look of a stocktaking): its line is made or changed; null — it waits to be counted. */
  const countItems = (counted: readonly { id: string; name: string; unit: string; accounted: string; account?: string; quantity: string | null }[]) => setForm((before) => {
    if (!before) return before
    const lines = [...before.lines]
    for (const one of counted) {
      const at = lines.findIndex((line) => line.itemId === one.id && (!one.account || !line.account || line.account === one.account))
      if (one.quantity === null) { if (at >= 0) lines.splice(at, 1) }
      else if (at >= 0) lines[at] = { ...lines[at], quantity: one.quantity }
      else lines.push({ ...NEW_LINE, key: nextKey(), itemId: one.id, itemName: one.name, unit: one.unit, quantity: one.quantity, accounted: one.accounted, account: one.account ?? "" })
    }
    return { ...before, lines }
  })
  const removeLine = (key: string) => setForm((before) => before && ({ ...before, lines: before.lines.filter((line) => line.key !== key) }))

  /** What was found has no paper: from the day the cost is kept its price is asked for (rule B-112). */
  const needsPrice = kind === "surplus" && lineForm === "price" && Boolean(form && carriesCost(costFrom, kind, form.date))
  const withoutPrice = (line: FormLine) => needsPrice && !/[1-9]/.test(readNumber(line.price) ?? "")

  /** The first thing that keeps «Записать» — or «Провести» — from going: said at its own field. */
  const problemFor = (posting: boolean) => {
    if (!form) return null
    if (!form.legalEntityId) return { field: "legalEntityId", line: 0 }
    if (newContract?.how === "with") {
      const begun = Boolean(newContract.number.trim() || newContract.date || newContract.validTo)
      if (!newContract.number.trim() && (posting || begun)) return { field: "contractNumber", line: 0 }
      if (newContract.date && newContract.validTo && newContract.validTo < newContract.date) return { field: "contractTo", line: 0 }
    }
    if (code && form.ownRate !== null && !rate) return { field: "rate", line: 0 }
    if (has("incoming") && incomingNumberOf(form.incomingNumber) === null) return { field: "incomingNumber", line: 0 }
    if (posting) {
      const alone = mixed && form.lines.length > 0 && onlyServices(kind, form.lines)
      for (const { field, id: needed } of POSTING_NEEDS) if (has(field) && !form[needed] && !(needed === "warehouseId" && (alone || (form.withoutWarehouse && !form.lines.length)))) return { field: needed, line: 0 }
      if (contracts && !form.contractId && !newContract) return { field: "contractId", line: 0 }
    }
    for (const [index, line] of form.lines.entries()) {
      if (!line.itemId) return { field: "itemId", line: index + 1 }
      if (byWarehouse && !line.warehouseId) return { field: "warehouseId", line: index + 1 }
      const one = figures[index]
      if (one && "problem" in one) return { field: one.problem === "tooBig" ? (byWarehouse ? "cost" : "price") : one.problem, line: index + 1 }
      if (posting && withoutPrice(line)) return { field: "priceNeeded", line: index + 1 }
      // Where a service beside the goods goes is said by a person (rule B-906); an account this person does not see has been said by another.
      if (posting && kind === "receipt" && mixed && line.service && !line.intoPrice && !line.costAccount && (accountsOpen || !card)) return { field: "costAccount", line: index + 1 }
    }
    return null
  }
  const problem = problemFor(triedPosting)
  const shownProblem = tried ? (problem ?? lineProblem) : lineProblem
  const isProblem = (field: string, line = 0) => shownProblem?.field === field && shownProblem.line === line

  const bodyOf = (written: Form) => ({
    legalEntityId: written.legalEntityId, date: written.date, priceMode: written.priceMode, comment: written.comment,
    // Of an e-qaimə, what did not come at all is not a line of the receipt.
    lines: written.lines.filter((line) => !eqaimeId || /[1-9]/.test(readNumber(line.quantity) ?? "1")).map((line) => ({
      itemId: line.itemId, quantity: line.quantity,
      ...(lineForm === "vat" ? { price: line.price, vatRate: code ? "none" : line.vatRate, ...(!code && "amount" in lineEntry(line) ? { amount: (lineEntry(line) as { amount: string }).amount } : {}) } : {}),
      ...((lineForm === "price" || (counting && sums)) && line.price.trim() ? { price: line.price } : {}),
      ...(byWarehouse ? { warehouseId: line.warehouseId, ...(line.cost.trim() ? { cost: line.cost } : {}) } : {}),
      ...(counting && line.accounted ? { accounted: line.accounted } : {}),
      ...(counting && line.account ? { account: line.account } : {}),
      ...(mixed && kind === "receipt" && line.service && (accountsOpen || line.intoPrice || !card) ? { intoPrice: line.intoPrice } : {}),
      ...((written.costAccountsInLines || services || (mixed && kind === "receipt" && line.service)) && line.costAccount ? { costAccount: line.costAccount, costItemId: line.costItemId || null } : {}),
    })),
    ...(has("operation") && written.operation ? { operation: written.operation } : {}),
    ...(has("counterparty") ? { counterpartyId: written.counterpartyId || null } : {}),
    ...(has("contract") && written.contractId ? { contractId: written.contractId } : {}),
    ...(code ? { rate: written.ownRate === null ? null : readRate(written.ownRate) } : {}),
    ...(has("warehouse") ? { warehouseId: written.warehouseId || null } : {}),
    // Said only when it is a person's own day, or when that day is taken back.
    ...(written.dueDate ? { dueDate: written.dueDate } : card?.dueByHand ? { dueDate: null } : {}),
    ...(due && sums ? advancesBody(written) : {}),
    ...(has("incoming") ? { incomingNumber: written.incomingNumber, incomingDate: written.incomingDate || null } : {}),
    ...(has("invoice") ? { invoiceId: written.invoiceId || null } : {}),
    ...(has("basis") ? { basis: written.basis } : {}),
    ...(has("costAccounts") ? { costAccountsInLines: written.costAccountsInLines, ...(!written.costAccountsInLines && written.costAccount ? { costAccount: written.costAccount, costItemId: written.costItemId || null } : {}) } : {}),
    // «Счёт расходов» of «Списание», «Счёт доходов» of «Оприходование» (rules B-444, B-454): said by whoever sees it.
    ...((kind === "writeoff" || kind === "surplus") && accountsOpen ? { costAccount: written.costAccount || null, costItemId: written.costItemId || null } : {}),
    ...(has("toWarehouse") ? { toWarehouseId: written.toWarehouseId || null } : {}),
    ...(has("responsible") ? { responsible: written.responsible } : {}),
    ...(has("inventory") ? { stocktakingId: written.stocktakingId || null } : {}),
    ...(has("signed") ? { signed: written.signed } : {}),
    ...(has("original") ? { originalReceived: written.originalReceived } : {}),
    // Said where it can be other than the program puts it itself.
    ...(kind === "receipt" && !code && (exempt || written.vatInCost || card?.vatInCost) ? { vatInCost: written.vatInCost } : {}),
    ...(eqaimeId && !card ? { eqaimeId } : {}),
    ...(bill && !card ? { billId: bill.id } : {}),
  })
  /**
   * A draft kept while the person goes on working (a long count): the server gets the form as it is, the form stays as
   * it is being typed. A line that is not right yet waits for the next time. One writing at a time.
   */
  const keep = async (): Promise<boolean> => {
    if (keeping.current) await keeping.current
    if (!form || !card || card.state !== "draft" || problemFor(false)) return false
    const run = async () => {
      try {
        const answer = await warehouseRequest<{ document: DocumentCard }>(`${base}/${card.id}`, { method: "PATCH", body: { ...bodyOf(form), updatedAt: version.current ?? card.updatedAt } })
        version.current = answer.document.updatedAt
        setCard(answer.document)
        setFailed("")
        return true
      } catch (error) {
        setFailed(problemText(error))
        return false
      }
    }
    keeping.current = run()
    const kept = await keeping.current
    keeping.current = null
    return kept
  }

  /**
   * The contract begun in the document becomes one of «Договоры», and the document takes it. "" — none was begun; null —
   * it could not be written, and what for is said.
   */
  const settleContract = async (): Promise<string | null> => {
    if (!form || !contractKind || !newContract || (newContract.how === "with" && !newContract.number.trim())) return ""
    try {
      const { contract } = await warehouseRequest<{ contract: Contract }>("/contracts", { method: "POST", body: {
        kind: contractKind, legalEntityId: form.legalEntityId, counterpartyId: form.counterpartyId,
        ...(newContract.how === "without" ? { without: true } : { number: newContract.number, date: newContract.date || null, validTo: newContract.validTo || null }),
      } })
      setContracts((before) => [contract, ...(before ?? []).filter((one) => one.id !== contract.id)])
      setNewContract(null)
      change({ contractId: contract.id })
      return contract.id
    } catch (error) {
      setFailed(problemText(error))
      return null
    }
  }

  /** «Записать», «Провести», «Провести и закрыть»: the form as it is on the screen, posted when asked. */
  const write = async (how: "write" | "post" | "postAndClose" = "write", then?: string, /** The next screen says it itself. */ quiet = false): Promise<DocumentCard | null> => {
    if (!form) return null
    const posting = how !== "write"
    setTried(true)
    setTriedPosting(posting)
    if (problemFor(posting)) return null
    setBusy(true)
    setLineProblem(null)
    setKept(null)
    try {
      if (keeping.current) await keeping.current
      const settled = await settleContract()
      if (settled === null) return null
      const body = { ...bodyOf(settled ? { ...form, contractId: settled } : form), ...(posting ? { post: true, key: pressKey() } : {}) }
      const answer = card
        ? await warehouseRequest<{ document: DocumentCard }>(`${base}/${card.id}`, { method: "PATCH", body: { ...body, updatedAt: version.current ?? card.updatedAt } })
        : await warehouseRequest<{ document: DocumentCard }>(base, { method: "POST", body })
      take(answer.document)
      setTried(false)
      setTriedPosting(false)
      setFailed("")
      if (!quiet) toast.success(t(posting ? "posted" : "written", { number: answer.document.number }))
      if (posting) onPosted?.(answer.document.id)
      if (then) router.push(then)
      else if (how === "postAndClose") router.push(back.href)
      else if (!card && pathOf) router.replace(pathOf(answer.document.id))
      return answer.document
    } catch (error) {
      if (error instanceof ErpError && error.code === "LINE_PROBLEM") {
        setLineProblem({ line: Number(error.more.line) || 0, field: String(error.more.field ?? "") })
      } else if (error instanceof ErpError && error.code === "REQUIRED" && typeof error.more.field === "string") {
        setLineProblem({ line: 0, field: error.more.field })
      }
      // Goods promised to somebody else (card 047f): said on a shelf of its own, with the ways on.
      const promised = readKeptRefusal(error)
      setKept(promised)
      setFailed(promised ? "" : problemText(error))
      return null
    } finally {
      setBusy(false)
    }
  }
  /** «Отменить проведение», «Пометить на удаление», «Снять пометку»: a press on the document as it is written. */
  const pressOn = async (action: "unpost" | "mark" | "unmark") => {
    if (!card) return
    setBusy(true)
    try {
      take((await warehouseRequest<{ document: DocumentCard }>(`${base}/${card.id}/${action}`, { method: "POST", body: action === "unmark" ? {} : { key: pressKey() } })).document)
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  /** «Создать на основании»: the new document opens, not posted. */
  const basedOn = async (target: DocumentKind) => {
    if (!card) return
    setBusy(true)
    try {
      const made = (await warehouseRequest<{ document: DocumentCard }>(`${base}/${card.id}/based-on`, { method: "POST", body: { kind: target } })).document
      router.push(`${DOCUMENT_PAGES[target]}/${made.id}`)
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  /** «Заполнить по счёту покупателя» (rule B-316): the invoice's lines take the place of the document's; the invoice is not touched. */
  const fillByInvoice = async () => {
    if (!form?.invoiceId) return
    setBusy(true)
    try {
      const { fill } = await warehouseRequest<{ fill: { invoice: InvoiceGlance; priceMode: PriceMode; lines: FilledLine[]; left: LeftLine[] } }>(`/invoices/${encodeURIComponent(form.invoiceId)}?fill=1${card ? `&without=${encodeURIComponent(card.id)}` : ""}`)
      setInvoice(fill.invoice)
      setLeft(fill.left)
      change({
        priceMode: fill.priceMode, lines: filledLines(fill.lines),
        ...(form.counterpartyId || !fill.invoice.counterpartyId ? {} : { counterpartyId: fill.invoice.counterpartyId, counterpartyName: fill.invoice.counterpartyName }),
      })
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  /** What the warehouse of a stocktaking holds at its date (rule B-435). */
  const readStock = () => {
    const query = new URLSearchParams({ organization: form!.legalEntityId, warehouse: form!.warehouseId, at: form!.date })
    return warehouseRequest<{ lines: { itemId: string; itemName: string; unit: string; quantity: string; account?: string; price?: string }[] }>(`${base}/fill?${query.toString()}`)
  }
  const filling = async (run: () => Promise<void>) => {
    setBusy(true)
    try {
      await run()
      setFailed("")
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }
  /** «Anbarda qalıqlar üzrə doldurmaq»: a line for each item the warehouse holds; the count starts from what the books say. */
  const fillByStock = () => filling(async () => {
    const { lines } = await readStock()
    change({ lines: lines.map((line) => ({ ...NEW_LINE, key: nextKey(), itemId: line.itemId, itemName: line.itemName, unit: line.unit,
      // A shelf cannot hold less than nothing, whatever the books say.
      quantity: shown(line.quantity.startsWith("-") ? "0" : line.quantity, SCALE.quantity), accounted: line.quantity, account: line.account ?? "", price: linePrice(line) })) })
  })
  /** The second item of the menu: «Кол-во учет» and «Цена» of the lines read again; «Кол-во факт» stays as counted. */
  const refillAccounted = () => filling(async () => {
    const held = (await readStock()).lines
    const booked = (line: FormLine) => held.find((one) => one.itemId === line.itemId && (!line.account || !one.account || one.account === line.account))
    setForm((before) => before && ({ ...before, lines: before.lines.map((line) => (line.itemId ? { ...line, accounted: booked(line)?.quantity ?? "0.000", price: linePrice(booked(line) ?? {}) || line.price } : line)) }))
  })
  /** «İnventarizasiya üzrə doldurmaq» (rule B-444): what the chosen stocktaking found over. */
  const fillByStocktaking = () => filling(async () => {
    const { lines } = await warehouseRequest<{ lines: { itemId: string; itemName: string; unit: string; quantity: string; price?: string }[] }>(`${base}/fill?stocktaking=${encodeURIComponent(form!.stocktakingId)}`)
    change({ lines: lines.map((line) => ({ ...NEW_LINE, key: nextKey(), itemId: line.itemId, itemName: line.itemName, unit: line.unit, quantity: shown(line.quantity, SCALE.quantity), price: linePrice(line) })) })
  })
  /** The price of a line whose item was just chosen: the card's, of what was found — the last purchase; without one, another item's price does not stay. */
  const priceAfter = (line: FormLine, item: FoundItem) => (offersPrice && !code ? linePrice(item) || (line.itemId ? "" : line.price) : counting && line.itemId !== item.id ? "" : line.price)
  /** «Подбор» hands its lines over: a line for each item taken, with the price of its card. */
  const takePicked = (picked: { item: Pickable; quantity: string }[]) => {
    setForm((before) => {
      if (!before) return before
      const lines = [...before.lines]
      for (const { item, quantity } of picked) {
        lines.push({ ...NEW_LINE, key: nextKey(), itemId: item.id, itemName: item.name, unit: item.unit, quantity, price: linePrice(item), vatRate: rateOf(item), accounted: counting ? item.stock : "" })
      }
      return { ...before, lines }
    })
  }
  /** The rows of a table take the place of the lines (rule A-82). */
  const takeOpening = (loaded: OpeningLine[]) => change({ lines: loaded.map((line) => ({
    ...NEW_LINE, key: nextKey(), itemId: line.itemId, itemName: line.itemName, unit: line.unit, warehouseId: line.warehouseId, warehouseName: line.warehouseName,
    quantity: shown(line.quantity, SCALE.quantity), cost: line.cost ? shown(line.cost, SCALE.money) : "",
  })) })

  const problemLine = (field: string, line = 0) => (isProblem(field, line) ? <FieldProblem text={t(`problems.${field}` as never)} testId={`problem-${field}-${line}`} /> : null)
  const canPick = editable && Boolean(form?.legalEntityId && form?.warehouseId)
  const typed = Boolean(form?.lines.length)
  const fillings: Filling[] = !form ? [] : [
    ...(has("invoice") && invoicesOpen ? [{ key: "by-invoice", label: t("fill.byInvoice"), needs: form.invoiceId ? "" : t("fill.needsInvoice"), asks: typed ? t("fill.replaces") : "", onFill: () => void fillByInvoice() }] : []),
    ...(counting ? [
      { key: "by-stock", label: t("fill.byStock"), needs: canPick ? "" : t("pick.needsWarehouse"), asks: typed ? t("fill.replacesByStock") : "", onFill: () => void fillByStock() },
      { key: "accounted", label: t("fill.accounted"), needs: canPick ? "" : t("pick.needsWarehouse"), asks: "", onFill: () => void refillAccounted() },
    ] : []),
    ...(kind === "surplus" ? [{ key: "by-stocktaking", label: t("fill.byStocktaking"), needs: form.stocktakingId ? "" : t("fill.needsStocktaking"), asks: typed ? t("fill.replacesByStocktaking") : "", onFill: () => void fillByStocktaking() }] : []),
  ]
  /** The two sums of a stocktaking: what was counted and what the books hold, at the prices of the lines (rule B-432). */
  const accountedSum = (line: FormLine): string => {
    const one = line.accounted ? lineFigures({ quantity: line.accounted.replace(/^-/, ""), price: line.price || "0", vatRate: "none" }, "on_top") : null
    return one && !("problem" in one) ? `${line.accounted.startsWith("-") && /[1-9]/.test(one.amount) ? "-" : ""}${one.amount}` : "0.00"
  }
  const accountedTotal = counting && form ? fromUnits(form.lines.reduce((sum, line) => sum + toUnits(accountedSum(line), SCALE.money), 0n), SCALE.money) : "0.00"
  /** «Счета затрат на закладке «Материалы»»: the tick opens its column in the lines (rule B-461). */
  const [accountsShown, showAccounts] = useAccountsShown()
  const seen = accountsOpen && accountsShown
  const accountColumns = [
    // With the VAT in the cost there is no account for it: the column goes, as in the program (rule A-13).
    ...accounts.filter((column) => !(services && column === "account") && !(column === "vatAccount" && kind === "receipt" && form?.vatInCost) && (ACCOUNTS_OF_BOOKS.includes(column) ? seen : sums)),
    ...((form?.costAccountsInLines || services) && accountsOpen ? ["costAccount" as const] : []),
  ]
  const ofRules = useTakenAccounts({ kind, services: services || (withServices && kind === "receipt"), open: accountsOpen, organization: form?.legalEntityId ?? "", day: form?.date.slice(0, 10) ?? "", itemIds: form?.lines.slice(0, 500).map((line) => line.itemId) ?? [] })
  /** What is owed in currency stands on the account of currency beside the one the rules name (card 047j). */
  const taken = useMemo(() => {
    if (!code || !ofRules.settlement) return ofRules
    const names = { ...ofRules.names }
    const settlement = Object.fromEntries(Object.entries(ofRules.settlement).map(([role, account]) => {
      if (!account) return [role, account]
      const own = accountInCurrency(account, code)
      names[own] ??= names[account]
      return [role, own]
    })) as typeof ofRules.settlement
    return { ...ofRules, settlement, names }
  }, [code, ofRules])
  /** «Срок оплаты» as it stands now: the day, the usual one, and where it comes from (rules A-28, A-28a). */
  const ownTerm = contracts?.find((one) => one.id === form?.contractId) ?? (card?.contract?.id === form?.contractId ? card?.contract : null)
  const usualDays = ownTerm?.dueSet ? ownTerm.dueDays : dueDays ?? 0
  const usualDue = form && dueDays !== null ? addDays(form.date.slice(0, 10), usualDays) : ""
  const due = usualDue ? { day: form?.dueDate || usualDue, usual: usualDue, byHand: Boolean(form?.dueDate) && form?.dueDate !== usualDue, days: usualDays, ofContract: ownTerm?.dueSet === true } : null
  const ahead = useAhead({ kind, form, total: totals.total, sums, documentId: card?.id ?? null, version: card?.updatedAt ?? "" })
  const bankAccount = entities.find((one) => one.id === form?.legalEntityId)?.bankAccount ?? ""

  return {
    kind, id, back, base, services, mixed, withServices, bill, currency, has, lineForm, byWarehouse, counting, accountColumns, bankAccount,
    card, form, entities, commands, warehouses, invoice, setInvoice, invoicesOpen, left, setLeft,
    failed, busy, figures, totals, accountedSum, accountedTotal, sums, accountsOpen, accountsShown, showAccounts, taken, editable, marked, posted, canPick, fillings,
    exempt, vatFree, rateOf, due, ahead, contracts, newContract, chooseContract, beginContract, typeContract, settleContract,
    change, chooseWarehouse, changeLine, addLine, addItem, addScanned, countItems, removeLine, priceAfter, takePicked, takeOpening,
    problemFor, shownProblem, isProblem, problemLine, write, keep, pressOn, basedOn, needsPrice, withoutPrice, closed, reload: load, kept, setKept,
  }
}
export type DocumentWork = ReturnType<typeof useDocument>
