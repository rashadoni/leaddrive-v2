/**
 * Documents of the books in the database: the number given in the transaction that first writes the document,
 * «Записать», «Пометить на удаление» and «Снять пометку» (card 014); «Провести», «Провести и закрыть», «Отменить
 * проведение», a posted document corrected in place and «Создать на основании» (card 015); «Реализация» — the goods
 * leave the warehouse, the sale names its CRM invoice, «Связанные документы» (card 016); the documents without a
 * counterparty and «Ввод остатков», whose lines name their own warehouses (017); «Перемещение» between two warehouses
 * and «Инвентаризация», which only records the count (018). Each document adds its own fields to this frame.
 */
import { orderBehind, syncOrderOfReceipt } from "@/lib/procurement/stock-receipt"
import { prisma, logAudit } from "@/lib/prisma"
import { refuseUnderPapers } from "@/lib/erp/landed-store"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { accountNames, costPlaces, documentAccounts, kindsOfItems, placesOf, readPolicyChoice, stockByAccount, type CostPlace } from "@/lib/erp/account-rules-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { contractKindOf, type Contract } from "@/lib/erp/contracts"
import { contractFor, readContracts } from "@/lib/erp/contracts-store"
import { BOOKS_CURRENCY } from "@/lib/erp/bank-accounts"
import { added, isForeign, partsInManats, RATE_SCALE } from "@/lib/erp/currency"
import { heldDebts, invoiceInCurrency, type CurrencyInvoiceLine } from "@/lib/erp/currency-books"
import { rateFor } from "@/lib/erp/currency-rates-store"
import { standingInCurrency } from "@/lib/erp/currency-store"
import { carriesCost } from "@/lib/erp/cost-layers"
import { divided } from "@/lib/erp/landed"
import { lastPrices, readCostFrom, readDocumentCost, unitCosts, type DocumentCost } from "@/lib/erp/cost-store"
import { takeAdvances, type AdvanceMode, type TakenAdvance } from "@/lib/erp/advance-offset"
import { advancesAt, NO_MONEY, OPENING_ACCOUNT, purchaseMoney, saleMoney, type AdvancesTaken } from "@/lib/erp/money-books"
import { MONEY_KINDS, type MoneyKind } from "@/lib/erp/money-documents"
import { namesAccount } from "@/lib/erp/account-rules"
import { isVatExempt, saleVatMode } from "@/lib/erp/accounting-settings-store"
import { fold, type VatRate } from "@/lib/erp/nomenclature"
import { pricesFor, salePrices } from "@/lib/erp/prices-store"
import { ratesOn } from "@/lib/erp/vat-rates-on"
import { readSaleOf } from "@/lib/erp/reserve-store"
import { addDays, hasTerm, termDays, type ContractTerm } from "@/lib/erp/payment-terms"
import { readPaymentTerms } from "@/lib/erp/payment-terms-store"
import { readWarehouses, responsibleOnDay } from "@/lib/erp/warehouses-store"
import { bringBookTo, lockDebts, stockOn, type StockLine } from "@/lib/erp/posting-store"
import { asWallClock, inTransaction, isPrisma, keepReceipt, nextNumber, pressedBefore, wallClock } from "@/lib/erp/document-writes"
import { fillFromBill, holdBill, readBillGlance, type BillGlance } from "@/lib/erp/bills-store"
import { refuseUntakenPayments } from "@/lib/erp/crm-invoice-store"
import { fillFromInvoice, readInvoiceGlance } from "@/lib/erp/sale-invoice-store"
import type { EqaimeGlance, ExpectedLine } from "@/lib/erp/eqaime-receipt"
import { answersFor, fillFromEqaime, holdInvoice, readEqaimeGlance } from "@/lib/erp/eqaime-receipt-store"
import {
  documentTotals, fromUnits, partOf, readNumber, SCALE, sumCameFirst, toUnits,
  type DocumentTotals, type LineFigures, type PriceMode,
} from "@/lib/erp/document-math"
import {
  BASED_ON, commandsOf, DEFAULT_PRICE_MODE, deviationOf, figuresOf, hasSums, incomingNumberOf, isServices, LINE_FORM, linesLimit, MIXED_KINDS, OPERATION_KINDS,
  POSTED_KINDS, STOCK_DIRECTION, WITH_COUNTERPARTY, WITHOUT_MOVES,
  type DocumentCommand, type DocumentInput, type DocumentKind, type DocumentState, type Operation,
} from "@/lib/erp/documents"
import type { FilledLine, InvoiceGlance, LeftLine } from "@/lib/erp/sale-invoice"
import { openingLines, type BadRow, type OpeningLine } from "@/lib/erp/opening-stock"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any

export interface DocumentLine extends Omit<LineFigures, "vatEntry"> {
  lineNo: number
  itemId: string
  itemName: string
  unit: string
  /** The line's own warehouse (rule A-81); null — the head names it. */
  warehouseId: string | null
  warehouseName: string
  /** «Кол-во учет» of a stocktaking's line (rule B-432); null — the document has none. */
  accounted: string | null
  /** «Счёт учёта» of a stocktaking's line (rule B-435); "" — the other documents take theirs from the rules of their day. */
  account: string
  /** «Счёт затрат» of a line of «Требование-накладная» (rule A-46a); "" — the head names it. */
  costAccount: string
  costItemId: string
  costItemName: string
  /** A service: nothing comes to the warehouse or leaves it (card 047p); of a receipt — its cost lies in the price of the goods beside it. */
  service: boolean
  intoPrice: boolean
  /** Of a receipt in currency (card 047j): the price and the sum as they were typed; the others are them in manats. */
  currencyPrice?: string
  currencyAmount?: string
}
export interface DocumentHead {
  id: string
  kind: DocumentKind
  legalEntityId: string
  legalEntityName: string
  number: string
  /** «2024-09-20T12:00:00»: the organization's wall clock. */
  date: string
  state: DocumentState
  priceMode: PriceMode
  comment: string
  authorName: string
  totals: DocumentTotals
  operation: Operation | null
  counterpartyId: string | null
  counterpartyName: string
  /** «Договор» (rule A-59). */
  contractId: string | null
  warehouseId: string | null
  warehouseName: string
  /** «Накладная №» and «от» (rules E-01, B-412); "" and null — not given. */
  incomingNumber: string
  incomingDate: string | null
  /** «Срок оплаты» (rule A-28): the day of the document where nothing was set; null — a document that opens no debt. */
  dueDate: string | null
  /** A person's own day: it no longer goes with the date. */
  dueByHand: boolean
  /** «Способ зачёта аванса» (rule R-02) of a receipt and a sale. */
  advanceMode: AdvanceMode
  /** «Счет на оплату» of a sale: the CRM invoice. */
  invoiceId: string | null
  /** «Основание» (rules B-442, B-452). */
  basis: string
  /** «Счета затрат на закладке «Материалы»» (rule B-461). */
  costAccountsInLines: boolean
  /** «Счёт затрат» and its cost item (rule A-46a); "" — each line names its own. */
  costAccount: string
  costItemId: string
  /** «Получатель» (rule B-421). */
  toWarehouseId: string | null
  toWarehouseName: string
  /** «Məsul şəxs» (rule B-431). */
  responsible: string
  /** «Подписан» of a sale, «Оригинал получен» of a receipt (rule E-08). */
  signed: boolean
  originalReceived: boolean
  /** «ƏDV qiymətə daxil et»: the VAT of a receipt lies in the cost of what was bought (rule A-13). */
  vatInCost: boolean
  /** The currency of its contract, the rate it stands at, and its sum in currency (rule D-13.3); of manats — "AZN", "1.000000" and nothing. */
  currency: string
  rate: string
  rateByHand: boolean
  currencyTotal: string | null
}
/** Who last changed «Накладная №» or «от», and when by the organization's clock (rule E-06). */
export interface EqaimeEntry { authorName: string; at: string }
/** The contract as a document shows it. */
export type ContractGlance = Pick<Contract, "id" | "name" | "number" | "date" | "validTo" | "without" | "closed" | "dueSet" | "dueDays" | "currency">
/** The stocktaking an «Оприходование» or a «Списание» was made from (rules B-444, B-454). */
export interface StocktakingGlance { id: string; number: string; date: string }
/** A payment that came or went ahead, as a person knows it. */
export interface AdvancePaper { id: string; kind: MoneyKind; number: string; date: string }
export interface DocumentCard extends DocumentHead {
  lines: DocumentLine[]
  commands: DocumentCommand[]
  /** «Создать на основании»: the kinds this document makes. */
  basedOn: DocumentKind[]
  /** The invoice of «Счет на оплату» as it is now; null — none. */
  invoice: InvoiceGlance | null
  /** «Договор» by its name and what it is; null — none stands there. */
  contract: ContractGlance | null
  stocktaking: StocktakingGlance | null
  /** The cost item of the head by its name; "" — none. */
  costItemName: string
  /** Whether this person sees the accounts of a document (rule A-46): the ones who read «Бухгалтерия» do. */
  accountsOpen?: boolean
  /** «Банковский счет» of the organization, from its card; "" — it has none and the field is not shown (rule B-412). */
  bankAccount: string
  eqaimeEntry: EqaimeEntry | null
  /** The incoming e-qaimə this «Поступление» was made from, and what of it did not come (card 024a). */
  eqaime: EqaimeGlance | null
  /** The supplier's bill of the CRM a service was received by (card 036). */
  bill: BillGlance | null
  /** What the goods it took cost and the batches they came from (rule B-508); null — it took none, or the cost is not kept. */
  cost: DocumentCost | null
  /** The day the cost is kept from; null — it is not. */
  costFrom: string | null
  /** The general days of a debt of this kind; null — it opens none. */
  dueDays: number | null
  /** «Расчёты» (rule R-02): of a posted invoice — what it took of each advance; of a draft — what a person named. */
  advances: (TakenAdvance & { document: AdvancePaper })[]
  updatedAt: string
  /** false — the person's profile shows no sums and the answer has none (lib/erp/hidden-sums.ts). */
  sums?: boolean
}

const dayOf = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null)

// The general setting «Способ расчёта НДС» (rule N-09a)

export async function readVatCalculation(orgId: string): Promise<PriceMode> {
  const row = await prisma.erpAccountingParameters.findFirst({ where: { organizationId: orgId }, select: { vatCalculation: true } })
  return row?.vatCalculation === "in_sum" ? "in_sum" : DEFAULT_PRICE_MODE
}

export async function writeVatCalculation(orgId: string, userId: string, mode: PriceMode): Promise<PriceMode> {
  const before = await readVatCalculation(orgId)
  await prisma.erpAccountingParameters.upsert({
    where: { organizationId: orgId },
    create: { organizationId: orgId, vatCalculation: mode, updatedById: userId },
    update: { vatCalculation: mode, updatedById: userId },
  })
  if (before !== mode) await logAudit(orgId, "update", "erp_accounting_parameters", orgId, "vatCalculation", { oldValue: { vatCalculation: before }, newValue: { vatCalculation: mode }, userId })
  return mode
}

// The lines

async function itemsOf(orgId: string, ids: readonly string[]): Promise<Map<string, { name: string; unit: string; kind: string | null }>> {
  const rows: { id: string; name: string; unit: string | null; erpKind: string | null }[] = ids.length
    ? await prisma.product.findMany({ where: { organizationId: orgId, id: { in: [...new Set(ids)] } }, select: { id: true, name: true, unit: true, erpKind: true } })
    : []
  return new Map(rows.map((row) => [row.id, { name: row.name, unit: row.unit ?? "", kind: row.erpKind }]))
}

interface CountedLine extends LineFigures { itemId: string; intoPrice: boolean; warehouseId: string | null; accounted: string | null; account: string | null; currencyPrice?: string; currencyAmount?: string }

/** The rate an item stands with in a new line: its own — or «ƏDV-siz» in a sale of a company that pays no VAT on this day (rule A-13). */
async function ratesFor(orgId: string, kind: DocumentKind, legalEntityId: string, itemIds: readonly string[], day: string): Promise<Map<string, VatRate>> {
  if (kind === "sale" && legalEntityId && (await isVatExempt(prisma, orgId, legalEntityId, day))) return new Map(itemIds.map((id) => [id, "none"]))
  return ratesOn(orgId, [...itemIds], day)
}
const priced = (price: string | number | undefined) => price !== undefined && String(price).trim() !== ""
/** Every line counted, or the first line that cannot be: its place and what is wrong with it. */
async function countLines(orgId: string, kind: DocumentKind, input: DocumentInput, date: string, mode: PriceMode): Promise<CountedLine[]> {
  const day = date.slice(0, 10)
  if (input.lines.length > linesLimit(kind)) throw new ErpRefusal("TOO_MANY_LINES", 400, { max: linesLimit(kind) })
  const itemIds = input.lines.map((line) => line.itemId)
  const ownWarehouse = LINE_FORM[kind] === "cost"
  const counting = LINE_FORM[kind] === "count"
  // A line of a stocktaking that came without «Кол-во учет» takes it from the books at the document's date (rule B-432).
  const place = { legalEntityId: input.legalEntityId, warehouseId: input.warehouseId ?? "", at: date }
  const [items, rates, warehouses, held] = await Promise.all([
    itemsOf(orgId, itemIds), LINE_FORM[kind] === "vat" ? ratesFor(orgId, kind, input.legalEntityId, itemIds, day) : new Map<string, VatRate>(),
    ownWarehouse ? warehouseNames(orgId, ids(input.lines.map((line) => line.warehouseId ?? null))) : new Map<string, string>(),
    counting && place.warehouseId ? stockByAccount(orgId, place, [...new Set(itemIds)]) : [],
  ])
  // One item goes in separate lines by its accounts (rule B-435); a line that names none takes the account of its goods,
  // or the one the rule of the day gives.
  const stock = new Map(held.map((one) => [`${one.itemId}|${one.account}`, one.quantity]))
  const accountOf = new Map(held.map((one) => [one.itemId, one.account]))
  const usual = counting ? await stockAccounts(orgId, input.legalEntityId, day, [...new Set(itemIds)]) : new Map<string, string>()
  // «Цена» of a stocktaking that came without one is what a unit costs at its date (rule B-435a).
  const costs = counting ? await unitCosts(prisma, orgId, { legalEntityId: input.legalEntityId, date }, [...new Set(input.lines.filter((line) => !priced(line.price)).map((line) => line.itemId))]) : new Map<string, string>()
  const known = counting ? await accountNames(orgId, [...new Set(input.lines.flatMap((line) => line.account ?? []))]) : {}
  return input.lines.map((line, index) => {
    const item = items.get(line.itemId)
    if (!item) throw new ErpRefusal("LINE_PROBLEM", 400, { line: index + 1, field: "itemId", problem: "unknown" })
    // «Услуги (акт)» takes services alone; an invoice of goods — goods and the services that came with them (rules CH-09, B-905, B-906); a document of the warehouse itself — goods.
    if (isServices(kind, input.operation) && item.kind !== "services") throw new ErpRefusal("LINE_PROBLEM", 400, { line: index + 1, field: "itemId", problem: "notService" })
    if (item.kind === "services" && !MIXED_KINDS.includes(kind)) throw new ErpRefusal("LINE_PROBLEM", 400, { line: index + 1, field: "itemId", problem: "service" })
    // The stock is kept by warehouses: a line of the opening stock without one is refused (rule A-81).
    if (ownWarehouse && !(line.warehouseId && warehouses.has(line.warehouseId))) {
      throw new ErpRefusal("LINE_PROBLEM", 400, { line: index + 1, field: "warehouseId", problem: line.warehouseId ? "unknown" : "required" })
    }
    const price = counting && !priced(line.price) ? costs.get(line.itemId) : line.price
    const figures = figuresOf(kind, { ...line, price, vatRate: line.vatRate ?? rates.get(line.itemId) }, mode)
    if ("problem" in figures) {
      const field = figures.problem === "tooBig" ? (ownWarehouse ? "cost" : "price") : figures.problem
      throw new ErpRefusal("LINE_PROBLEM", 400, { line: index + 1, field, problem: figures.problem })
    }
    let accounted: string | null = null
    let account: string | null = null
    if (counting) {
      if (line.account && !(line.account in known)) throw new ErpRefusal("LINE_PROBLEM", 400, { line: index + 1, field: "account", problem: "unknown" })
      account = line.account || accountOf.get(line.itemId) || usual.get(line.itemId) || null
      // Below zero too: goods sold with an earlier day than they came (rule B-313).
      const held = readNumber(line.accounted ?? stock.get(`${line.itemId}|${account}`) ?? "0")
      if (held === null) throw new ErpRefusal("LINE_PROBLEM", 400, { line: index + 1, field: "accounted", problem: "quantity" })
      accounted = fromUnits(toUnits(held, SCALE.quantity), SCALE.quantity)
    }
    return { ...figures, itemId: line.itemId, warehouseId: ownWarehouse ? line.warehouseId ?? null : null, accounted, account, intoPrice: kind === "receipt" && item.kind === "services" && !isServices(kind, input.operation) && line.intoPrice === true }
  })
}

/** «Счёт учёта» the rule of a day gives each item. */
async function stockAccounts(orgId: string, legalEntityId: string, day: string, itemIds: readonly string[]): Promise<Map<string, string>> {
  const [accounts, kinds] = await Promise.all([documentAccounts(orgId, legalEntityId, day), kindsOfItems(orgId, itemIds)])
  return new Map(itemIds.map((id) => [id, accounts.kinds[kinds[id] ?? "goods"].stock ?? ""]))
}

/**
 * The account the document names itself (rules A-46, A-46a, B-444, B-454): it keeps what a person chose; not said — it
 * stays as it is, and a new one takes the program's own, where there is one. With the tick of «Требование-накладная» each
 * line has its account, without it the head.
 */
async function costsOf(orgId: string, kind: DocumentKind, input: DocumentInput, date: string, id?: string): Promise<{ head: CostPlace; lines: CostPlace[] }> {
  const none: CostPlace = { costAccount: null, costItemId: null }
  if (kind === "receipt" && !isServices(kind, input.operation)) {
    // Of a service beside the goods only a person says where it goes: no account stands there by itself (rule B-906).
    const asked = input.lines.map((line) => (line.intoPrice || !line.costAccount ? null : line))
    if (!asked.some(Boolean)) return { head: none, lines: input.lines.map(() => none) }
    const choice = await readPolicyChoice(orgId, "services", input.legalEntityId, date.slice(0, 10))
    const lines: CostPlace[] = []
    for (const line of asked) lines.push(line ? (await placesOf(orgId, choice, [line]))[0] : none)
    return { head: none, lines }
  }
  const services = isServices(kind, input.operation)
  if (!namesAccount(kind) && !services) return { head: none, lines: [] }
  const before = id ? await readDocument(orgId, kind, id) : null
  const said = (one: { costAccount?: string | null; costItemId?: string | null }, stood?: { costAccount: string; costItemId: string }): Partial<CostPlace> =>
    (one.costAccount === undefined && stood?.costAccount ? { costAccount: stood.costAccount, costItemId: stood.costItemId || null } : { costAccount: one.costAccount ?? null, costItemId: one.costItemId ?? null })
  const placed = async (asked: Partial<CostPlace>[]) => (services || kind === "requisition"
    ? placesOf(orgId, await readPolicyChoice(orgId, services ? "services" : "requisition", input.legalEntityId, date.slice(0, 10)), asked)
    : namesAccount(kind) ? costPlaces(orgId, kind, asked) : [])
  if (!services && (kind !== "requisition" || input.costAccountsInLines !== true)) return { head: (await placed([said(input, before ?? undefined)]))[0], lines: [] }
  const taken = new Set<number>()
  const lines = input.lines.map((line) => {
    const at = (before?.lines ?? []).findIndex((one, index) => one.itemId === line.itemId && !taken.has(index))
    if (at >= 0) taken.add(at)
    return said(line, at >= 0 ? before!.lines[at] : undefined)
  })
  return { head: none, lines: await placed(lines) }
}

/** «Договор» of the document (rule A-59): the one named, the one it has while its organization and counterparty stay, or the only open one. */
async function contractOf(orgId: string, kind: DocumentKind, input: DocumentInput, id?: string): Promise<string | null> {
  const contractKind = contractKindOf(kind)
  if (!contractKind || !input.counterpartyId) return null
  const stood: { contractId: string | null } | null = id && !input.contractId ? await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id }, select: { contractId: true } }) : null
  return contractFor(orgId, { kind: contractKind, legalEntityId: input.legalEntityId, counterpartyId: input.counterpartyId }, input.contractId, stood?.contractId)
}

/**
 * «Срок оплаты» (rules A-28, A-28a): the day a person named, or the date of the document with the days of its contract —
 * without them, of the general setting. A person's own day stays when the date is changed; the usual one goes with it.
 */
async function dueOf(orgId: string, kind: DocumentKind, input: DocumentInput, date: string, contractId: string | null, id?: string): Promise<{ dueDate: Date | null; dueByHand: boolean }> {
  if (!hasTerm(kind)) return { dueDate: null, dueByHand: false }
  const [terms, contract, stood]: [Awaited<ReturnType<typeof readPaymentTerms>>, ContractTerm | null, { dueDate: Date | null; dueByHand: boolean } | null] = await Promise.all([
    readPaymentTerms(orgId),
    contractId ? prisma.erpContract.findFirst({ where: { organizationId: orgId, id: contractId }, select: { dueSet: true, dueDays: true } }) : null,
    id && input.dueDate === undefined ? prisma.erpDocument.findFirst({ where: { organizationId: orgId, id }, select: { dueDate: true, dueByHand: true } }) : null,
  ])
  const usual = addDays(date.slice(0, 10), termDays(kind, terms, contract))
  const own = input.dueDate ?? (stood?.dueByHand ? dayOf(stood.dueDate) : null)
  return own && own !== usual ? { dueDate: new Date(`${own}T00:00:00.000Z`), dueByHand: true } : { dueDate: new Date(`${usual}T00:00:00.000Z`), dueByHand: false }
}

/**
 * The currency of a receipt is the one of its contract, and its rate — the one a person wrote, or of the Central Bank on its day (rules D-13.2, D-13.3); null — manats.
 * A rate written by hand stays while nothing is said of it.
 */
async function currencyTerms(orgId: string, kind: DocumentKind, input: DocumentInput, date: string, contractId: string | null, id?: string): Promise<{ currency: string; rate: string; byHand: boolean } | null> {
  if (kind !== "receipt" || !contractId) return null
  const contract: { currency: string } | null = await prisma.erpContract.findFirst({ where: { organizationId: orgId, id: contractId }, select: { currency: true } })
  if (!contract || !isForeign(contract.currency)) return null
  const { currency } = contract
  // An e-qaimə is of a payer of taxes here, and it is in manats.
  if (input.eqaimeId) throw new ErpRefusal("CONTRACT_CURRENCY", 409, { field: "contractId", currency })
  const stood: { currency: string; rate: unknown; rateByHand: boolean } | null = id && input.rate === undefined ? await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id }, select: { currency: true, rate: true, rateByHand: true } }) : null
  if (input.rate) return { currency, rate: decimal(input.rate, RATE_SCALE), byHand: true }
  if (stood?.rateByHand && stood.currency === currency) return { currency, rate: decimal(stood.rate, RATE_SCALE), byHand: true }
  return { currency, rate: (await rateFor(orgId, currency, date.slice(0, 10))).rate, byHand: false }
}
/** Lines typed in currency, in manats: together they make the sum of the document by its rate, to the kopeck. */
function linesInManats(kind: DocumentKind, lines: readonly CountedLine[], rate: string): CountedLine[] {
  const parts = partsInManats(lines.map((line) => line.amount), rate)
  return lines.map((line, index) => {
    const figures = figuresOf(kind, { quantity: line.quantity, amount: parts[index], price: "0", vatRate: "none" }, "on_top")
    if ("problem" in figures) throw new ErpRefusal("LINE_PROBLEM", 400, { line: index + 1, field: "price", problem: figures.problem })
    return { ...line, ...figures, currencyPrice: line.priceKept ?? line.price, currencyAmount: line.amount }
  })
}

async function warehouseNames(orgId: string, warehouseIds: readonly string[]): Promise<Map<string, string>> {
  const rows: { id: string; name: string }[] = warehouseIds.length
    ? await prisma.erpWarehouse.findMany({ where: { organizationId: orgId, id: { in: [...warehouseIds] } }, select: { id: true, name: true } })
    : []
  return new Map(rows.map((row) => [row.id, row.name]))
}

const lineData = (orgId: string, documentId: string, lines: readonly CountedLine[], costs: readonly CostPlace[]) => lines.map((line, index) => ({
  organizationId: orgId, documentId, lineNo: index + 1, itemId: line.itemId,
  quantity: line.quantity, price: line.priceKept ?? line.price, amount: line.amount, vatRate: line.vatRate, vat: line.vat, total: line.total,
  warehouseId: line.warehouseId, accountedQuantity: line.accounted, stockAccount: line.account, ...(costs[index] ?? {}), intoPrice: line.intoPrice, ...(line.currencyPrice === undefined ? {} : { currencyPrice: line.currencyPrice, currencyAmount: line.currencyAmount }),
}))

// Reading

interface HeadRow {
  id: string; kind: string; legalEntityId: string; number: string; date: Date; state: string; priceMode: string
  comment: string; authorId: string; updatedAt: Date; operation: string | null; counterpartyId: string | null; contractId: string | null
  warehouseId: string | null; incomingNumber: string; incomingDate: Date | null; postingNo: number
  invoiceId: string | null; basedOnId: string | null; basis: string; costAccountsInLines: boolean; costAccount: string | null; costItemId: string | null; otherIncomeId: string | null
  toWarehouseId: string | null; responsible: string; signed: boolean; originalReceived: boolean; vatInCost: boolean; eqaimeId: string | null; eqaimeLines: unknown; billId: string | null
  dueDate: Date | null; dueByHand: boolean; advanceMode: AdvanceMode; currency: string; rate: unknown; rateByHand: boolean; currencyAmount: unknown
}
interface LineRow {
  documentId: string; lineNo: number; itemId: string; warehouseId: string | null
  quantity: unknown; price: unknown; amount: unknown; vatRate: string; vat: unknown; total: unknown; accountedQuantity: unknown
  stockAccount: string | null; costAccount: string | null; costItemId: string | null; currencyPrice: unknown; currencyAmount: unknown; intoPrice: boolean
}
const decimal = (value: unknown, scale: number) => fromUnits(toUnits(String(value), scale), scale)
/** A line without its VAT, both to the kopeck: what its goods cost. */
const netOf = (line: { total: unknown; vat: unknown }, /** The VAT stays in it (rule A-13). */ whole = false) => fromUnits(toUnits(String(line.total), SCALE.money) - (whole ? 0n : toUnits(decimal(line.vat, SCALE.lineVat), SCALE.money)), SCALE.money)

function linesOf(rows: readonly LineRow[], items: Map<string, { name: string; unit: string; kind?: string | null }>, warehouses: Map<string, string> = new Map(), costItems: Map<string, string> = new Map()): (DocumentLine & { vatEntry: string })[] {
  return rows.map((row) => {
    const vat = decimal(row.vat, SCALE.lineVat)
    return {
      lineNo: row.lineNo, itemId: row.itemId, itemName: items.get(row.itemId)?.name ?? "", unit: items.get(row.itemId)?.unit ?? "",
      quantity: decimal(row.quantity, SCALE.quantity), price: decimal(row.price, SCALE.price), amount: decimal(row.amount, SCALE.money),
      vatRate: row.vatRate as VatRate, vat, vatEntry: decimal(vat, SCALE.money), total: decimal(row.total, SCALE.money),
      warehouseId: row.warehouseId, warehouseName: row.warehouseId ? warehouses.get(row.warehouseId) ?? "" : "",
      accounted: row.accountedQuantity === null || row.accountedQuantity === undefined ? null : decimal(row.accountedQuantity, SCALE.quantity),
      account: row.stockAccount ?? "", costAccount: row.costAccount ?? "", costItemId: row.costItemId ?? "", costItemName: row.costItemId ? costItems.get(row.costItemId) ?? "" : "", service: items.get(row.itemId)?.kind === "services", intoPrice: row.intoPrice === true,
      ...(row.currencyPrice === null || row.currencyPrice === undefined ? {} : { currencyPrice: decimal(row.currencyPrice, SCALE.price), currencyAmount: decimal(row.currencyAmount, SCALE.money) }),
    }
  })
}

const ids = (values: (string | null)[]) => [...new Set(values.filter((value): value is string => Boolean(value)))]

async function namesOf(orgId: string, rows: readonly HeadRow[]) {
  const [entities, users, parties, warehouses] = await Promise.all([
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId, id: { in: ids(rows.map((row) => row.legalEntityId)) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.user.findMany({ where: { organizationId: orgId, id: { in: ids(rows.map((row) => row.authorId)) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string | null }[]>,
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: ids(rows.map((row) => row.counterpartyId)) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.erpWarehouse.findMany({ where: { organizationId: orgId, id: { in: ids(rows.flatMap((row) => [row.warehouseId, row.toWarehouseId])) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
  ])
  return {
    entity: new Map(entities.map((row) => [row.id, row.name])), user: new Map(users.map((row) => [row.id, row.name ?? ""])),
    party: new Map(parties.map((row) => [row.id, row.name])), warehouse: new Map(warehouses.map((row) => [row.id, row.name])),
  }
}

function headOf(row: HeadRow, lines: readonly { amount: string; vatEntry: string; total: string }[], names: Awaited<ReturnType<typeof namesOf>>): DocumentHead {
  return {
    id: row.id, kind: row.kind as DocumentKind, legalEntityId: row.legalEntityId, legalEntityName: names.entity.get(row.legalEntityId) ?? "",
    number: row.number, date: wallClock(row.date), state: row.state as DocumentState, priceMode: row.priceMode as PriceMode,
    comment: row.comment, authorName: names.user.get(row.authorId) ?? "", totals: documentTotals(lines),
    operation: (row.operation as Operation | null) ?? null,
    counterpartyId: row.counterpartyId, counterpartyName: row.counterpartyId ? names.party.get(row.counterpartyId) ?? "" : "",
    contractId: row.contractId,
    warehouseId: row.warehouseId, warehouseName: row.warehouseId ? names.warehouse.get(row.warehouseId) ?? "" : "",
    incomingNumber: row.incomingNumber, incomingDate: dayOf(row.incomingDate), invoiceId: row.invoiceId,
    // A document written before there was a term waits for nothing: the day it was made (rule A-27).
    dueDate: hasTerm(row.kind as DocumentKind) ? dayOf(row.dueDate) ?? wallClock(row.date).slice(0, 10) : null, dueByHand: row.dueByHand, advanceMode: row.advanceMode,
    basis: row.basis, costAccountsInLines: row.costAccountsInLines, costAccount: row.costAccount ?? "", costItemId: row.costItemId ?? row.otherIncomeId ?? "",
    toWarehouseId: row.toWarehouseId, toWarehouseName: row.toWarehouseId ? names.warehouse.get(row.toWarehouseId) ?? "" : "", responsible: row.responsible,
    signed: row.signed, originalReceived: row.originalReceived, vatInCost: row.vatInCost,
    currency: row.currency, rate: decimal(row.rate, RATE_SCALE), rateByHand: row.rateByHand, currencyTotal: isForeign(row.currency) ? decimal(row.currencyAmount, SCALE.money) : null,
  }
}

/** «Банковский счет» of each organization, as its card holds it: the number and the bank. */
export async function bankAccounts(orgId: string, legalEntityIds: readonly string[]): Promise<Map<string, string>> {
  const rows: { id: string; bankName: string; bankAccount: string }[] = await prisma.erpLegalEntity.findMany({
    where: { organizationId: orgId, id: { in: [...legalEntityIds] } }, select: { id: true, bankName: true, bankAccount: true },
  })
  return new Map(rows.map((row) => [row.id, row.bankAccount ? [row.bankAccount, row.bankName].filter(Boolean).join(", ") : ""]))
}

/** At most this many documents a list; the newest first. */
export const DOCUMENT_LIST_LIMIT = 500

export async function listDocuments(orgId: string, kind: DocumentKind, options: { legalEntityId?: string } = {}): Promise<{ documents: DocumentHead[]; more: boolean }> {
  const rows: HeadRow[] = await prisma.erpDocument.findMany({
    where: { organizationId: orgId, kind, ...(options.legalEntityId ? { legalEntityId: options.legalEntityId } : {}) },
    orderBy: [{ date: "desc" }, { number: "desc" }],
    take: DOCUMENT_LIST_LIMIT + 1,
  })
  const shown = rows.slice(0, DOCUMENT_LIST_LIMIT)
  const lineRows: LineRow[] = shown.length
    ? await prisma.erpDocumentLine.findMany({ where: { organizationId: orgId, documentId: { in: shown.map((row) => row.id) } } })
    : []
  const byDocument = new Map<string, LineRow[]>()
  for (const line of lineRows) byDocument.set(line.documentId, [...(byDocument.get(line.documentId) ?? []), line])
  const names = await namesOf(orgId, shown)
  return {
    documents: shown.map((row) => headOf(row, linesOf(byDocument.get(row.id) ?? [], new Map()), names)),
    more: rows.length > DOCUMENT_LIST_LIMIT,
  }
}

export async function readDocument(orgId: string, kind: DocumentKind, id: string): Promise<DocumentCard> {
  const row: HeadRow | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind, id } })
  if (!row) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const lineRows: LineRow[] = await prisma.erpDocumentLine.findMany({ where: { organizationId: orgId, documentId: id }, orderBy: { lineNo: "asc" } })
  const costItemIds = ids([row.costItemId, ...lineRows.map((line) => line.costItemId)])
  const [items, names, invoice, banks, warehouses, stocktaking, eqaimeEntry, costItems, contracts, cost, costFrom, terms, advances, bill] = await Promise.all([
    itemsOf(orgId, lineRows.map((line) => line.itemId)), namesOf(orgId, [row]),
    row.invoiceId ? readInvoiceGlance(orgId, row.invoiceId, id) : null, bankAccounts(orgId, [row.legalEntityId]),
    warehouseNames(orgId, ids(lineRows.map((line) => line.warehouseId))),
    MADE_FROM_STOCKTAKING.includes(kind) && row.basedOnId ? readStocktaking(orgId, row.basedOnId) : null,
    readEqaimeEntry(orgId, id),
    row.otherIncomeId ? (prisma.erpOtherIncomeExpense.findMany({ where: { organizationId: orgId, id: row.otherIncomeId }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>)
      : costItemIds.length ? (prisma.erpCostItem.findMany({ where: { organizationId: orgId, id: { in: costItemIds } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>) : [],
    row.contractId ? readContracts(orgId, { ids: [row.contractId] }) : [],
    row.state === "posted" && STOCK_DIRECTION[kind] === "out" ? readDocumentCost(prisma, orgId, id) : null,
    readCostFrom(prisma, orgId),
    hasTerm(kind) ? readPaymentTerms(orgId) : null,
    hasTerm(kind) ? shownAdvances(orgId, row) : [],
    row.billId ? readBillGlance(orgId, row.billId) : null,
  ])
  const services = isServices(kind, row.operation as Operation | null)
  const costNames = new Map(costItems.map((one) => [one.id, one.name]))
  const lines = linesOf(lineRows, items, warehouses, costNames)
  const eqaime = row.eqaimeId ? await readEqaimeGlance(orgId, row.eqaimeId, row.eqaimeLines, lines) : null
  return {
    ...headOf(row, lines, names),
    lines: lines.map(({ vatEntry: _entry, ...line }) => line),
    // A service makes neither a transfer nor a sale; it is paid as any purchase.
    commands: commandsOf(row.state as DocumentState, kind).filter((one) => one !== "basedOn" || !services),
    basedOn: services ? [] : [...BASED_ON[kind]], bill,
    costItemName: costNames.get(row.costItemId ?? row.otherIncomeId ?? "") ?? "",
    invoice, contract: contracts[0] ? glanceOf(contracts[0]) : null, stocktaking, bankAccount: banks.get(row.legalEntityId) ?? "", eqaimeEntry, eqaime: eqaime?.glance ?? null, cost, costFrom, dueDays: hasTerm(kind) && terms ? termDays(kind, terms) : null,
    advances, updatedAt: row.updatedAt.toISOString(),
  }
}
async function papersOf(orgId: string, documentIds: readonly string[]): Promise<Map<string, AdvancePaper>> {
  const rows: { id: string; kind: string; number: string; date: Date }[] = documentIds.length ? await prisma.erpDocument.findMany({ where: { organizationId: orgId, id: { in: [...documentIds] } }, select: { id: true, kind: true, number: true, date: true } }) : []
  return new Map(rows.map((row) => [row.id, { id: row.id, kind: row.kind as MoneyKind, number: row.number, date: wallClock(row.date) }]))
}
const withPapers = async (orgId: string, rows: readonly TakenAdvance[]) => {
  const papers = await papersOf(orgId, rows.map((row) => row.documentId))
  return rows.flatMap((row) => (papers.has(row.documentId) ? [{ ...row, document: papers.get(row.documentId)! }] : [])).sort((a, b) => (`${a.document.date}|${a.document.number}` < `${b.document.date}|${b.document.number}` ? -1 : 1))
}
async function shownAdvances(orgId: string, row: HeadRow): Promise<DocumentCard["advances"]> {
  if (row.state !== "posted") return withPapers(orgId, (await namedAdvances(prisma, orgId, row.id)).map((one) => ({ ...one, vat: "0.00" })))
  const facts = (await prisma.$queryRaw`
    SELECT "settlementDocumentId" AS "documentId", COALESCE(SUM(CASE "currency" WHEN '' THEN "amount" ELSE "currencyAmount" END) FILTER (WHERE "kind" <> 'advance.vat'), 0)::text AS "amount", COALESCE(SUM("amount") FILTER (WHERE "kind" = 'advance.vat'), 0)::text AS "vat"
      FROM "erp_facts" WHERE "organizationId" = ${orgId} AND "documentId" = ${row.id} AND "kind" LIKE 'advance.%' GROUP BY 1 HAVING SUM("amount") <> 0`) as TakenAdvance[]
  return withPapers(orgId, facts.map((one) => ({ documentId: one.documentId, amount: decimal(one.amount, SCALE.money), vat: decimal(one.vat, SCALE.money) })))
}
/** The advances an invoice of this counterparty may take on its day, the earliest first — for the screen, before it is posted. */
export async function readAdvances(orgId: string, kind: "receipt" | "sale", asked: { legalEntityId: string; counterpartyId: string; contractId: string; date?: string; documentId?: string }): Promise<{ advances: { left: string; document: AdvancePaper }[] }> {
  const own: { number: string } | null = asked.documentId ? await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id: asked.documentId }, select: { number: true } }) : null
  const contract: { currency: string } | null = await prisma.erpContract.findFirst({ where: { organizationId: orgId, id: asked.contractId }, select: { currency: true } })
  if (isForeign(contract?.currency)) {
    // In dollars a person sees and names dollars (rule D-13.3).
    const debts = await heldDebts(prisma, orgId, asked.legalEntityId, { id: asked.documentId ?? "\uffff", date: asked.date ?? (await organizationNow(orgId)) }, { counterpartyId: asked.counterpartyId, contractId: asked.contractId })
    const open = standingInCurrency(debts, contract.currency).advances
    return { advances: (await withPapers(orgId, open.map((one) => ({ documentId: one.documentId, amount: one.left, vat: "0.00" })))).map((one) => ({ left: one.amount, document: one.document })) }
  }
  // A new document has no number yet: of one second it is the last.
  const { advances } = await advancesAt(prisma, orgId, kind === "receipt" ? "supplier" : "customer", { ...asked, id: asked.documentId ?? "", date: asked.date ?? (await organizationNow(orgId)), number: own?.number ?? "\uffff" })
  return { advances: (await withPapers(orgId, advances.map((one) => ({ documentId: one.documentId, amount: decimal(one.left, SCALE.money), vat: "0.00" })))).map((one) => ({ left: one.amount, document: one.document })) }
}

const glanceOf = ({ id, name, number, date, validTo, without, closed, dueSet, dueDays, currency }: Contract): ContractGlance => ({ id, name, number, date, validTo, without, closed, dueSet, dueDays, currency })

async function readEqaimeEntry(orgId: string, documentId: string): Promise<EqaimeEntry | null> {
  const entry: { authorId: string; createdAt: Date } | null = await prisma.erpEqaimeEntry.findFirst({
    where: { organizationId: orgId, documentId }, orderBy: { createdAt: "desc" }, select: { authorId: true, createdAt: true },
  })
  if (!entry) return null
  const [author, at] = await Promise.all([
    prisma.user.findFirst({ where: { organizationId: orgId, id: entry.authorId }, select: { name: true } }) as Promise<{ name: string | null } | null>,
    organizationNow(orgId, entry.createdAt),
  ])
  return { authorName: author?.name ?? "", at }
}

/** The kinds that a stocktaking makes, and that may name one (rule B-434). */
const MADE_FROM_STOCKTAKING: readonly DocumentKind[] = BASED_ON.stocktaking
async function readStocktaking(orgId: string, id: string): Promise<StocktakingGlance | null> {
  const row: { id: string; number: string; date: Date } | null = await prisma.erpDocument.findFirst({
    where: { organizationId: orgId, kind: "stocktaking", id }, select: { id: true, number: true, date: true },
  })
  return row && { id: row.id, number: row.number, date: wallClock(row.date) }
}

/** What «Создать» opens; a sale made from a CRM invoice comes with its counterparty and its lines (rule CH-01). */
export interface NewDocument {
  legalEntityId: string | null; date: string; priceMode: PriceMode; warehouseId: string | null; operation: Operation | null; commands: DocumentCommand[]
  counterpartyId: string | null; counterpartyName: string
  invoice: InvoiceGlance | null; lines: (FilledLine & { amount?: string })[]; left: LeftLine[]
  /** The e-qaimə a receipt is made from: its number and day (card 024a). */
  incomingNumber: string; incomingDate: string | null
  /** «Məsul şəxs» of a stocktaking: who is in charge of the warehouse on this day. */
  responsible: string
  /** The day the cost is kept from (rule B-112): what is found needs a price from then on. */
  costFrom: string | null
  /** Days the debt of this kind of document may wait by the general setting; null — it opens no debt (rule A-28). */
  dueDays: number | null
  /** The supplier's bill of the CRM a service is received by (rule CH-09). */
  bill: BillGlance | null
}

/**
 * What «Создать» opens: the only organization, the clock now, the general setting of the price mode (rule N-09a),
 * the person's main warehouse, «Товары (накладная)».
 */
export async function newDocument(orgId: string, userId: string, kind: DocumentKind, invoiceId?: string, eqaimeId?: string, asked: { operation?: Operation; billId?: string; /** The goods kept for a customer (card 047f). */ reservationId?: string } = {}): Promise<NewDocument> {
  const services = isServices(kind, asked.operation)
  const [entities, date, priceMode, warehouses, filled, received, costFrom, terms, bill, promised] = await Promise.all([
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true }, take: 2 }) as Promise<{ id: string }[]>,
    organizationNow(orgId),
    readVatCalculation(orgId),
    readWarehouses(orgId, userId),
    kind === "sale" && invoiceId ? fillFromInvoice(orgId, invoiceId) : null,
    kind === "receipt" && eqaimeId ? fillFromEqaime(orgId, eqaimeId) : null,
    readCostFrom(prisma, orgId),
    hasTerm(kind) ? readPaymentTerms(orgId) : null,
    services && asked.billId ? fillFromBill(orgId, asked.billId) : null,
    kind === "sale" && asked.reservationId ? readSaleOf(orgId, asked.reservationId) : null,
  ])
  const kept = promised ? await saleLines(orgId, promised.place.legalEntityId, promised.lines, date, promised.counterpartyId) : null
  const warehouseId = services ? null : promised?.place.warehouseId ?? warehouses.mainId ?? warehouses.warehouses[0]?.id ?? null
  return {
    legalEntityId: promised?.place.legalEntityId ?? received?.legalEntityId ?? (entities.length === 1 ? entities[0].id : null), date, priceMode: promised ? "on_top" : received?.priceMode ?? filled?.priceMode ?? priceMode,
    warehouseId, responsible: kind === "stocktaking" && warehouseId ? (await responsibleOnDay(orgId, warehouseId, date.slice(0, 10))) ?? "" : "",
    operation: OPERATION_KINDS.includes(kind) ? (services ? "services" : "goods") : null, commands: commandsOf(null, kind), bill,
    counterpartyId: promised?.counterpartyId ?? bill?.counterpartyId ?? received?.counterpartyId ?? filled?.invoice.counterpartyId ?? null,
    counterpartyName: promised ? promised.counterparty : bill?.counterpartyId ? bill.counterpartyName : received?.counterpartyName ?? (filled?.invoice.counterpartyId ? filled.invoice.counterpartyName : ""),
    invoice: filled?.invoice ?? null, lines: kept ?? received?.lines ?? filled?.lines ?? [], left: filled?.left ?? [],
    incomingNumber: received?.incomingNumber ?? "", incomingDate: received?.incomingDate ?? null, costFrom, dueDays: hasTerm(kind) && terms ? termDays(kind, terms) : null,
  }
}

/** The goods kept for a customer as the lines of a sale: at the price the deal or the quote named, else at the one of the item's card (card 047f). */
async function saleLines(orgId: string, legalEntityId: string, lines: readonly { itemId: string; name: string; unit: string; quantity: string; price: string | null }[], date: string, counterpartyId: string): Promise<FilledLine[]> {
  const ids = lines.map((line) => line.itemId)
  const [rates, prices] = await Promise.all([ratesFor(orgId, "sale", legalEntityId, ids, date.slice(0, 10)), salePrices(orgId, ids, { counterpartyId, day: date.slice(0, 10) })])
  return lines.map((line) => ({ itemId: line.itemId, itemName: line.name, unit: line.unit, quantity: line.quantity, price: line.price ?? prices.get(line.itemId) ?? "", vatRate: rates.get(line.itemId) ?? "18" }))
}

// «Записать», «Провести», «Отменить проведение»

interface Locked { state: string; updatedAt: Date; legalEntityId: string; numberYear: number; number: string; postingNo: number; incomingNumber: string; incomingDate: Date | null }

/** The document, locked for the rest of the transaction (step 1 of the order of posting). */
async function lockDocument(tx: Tx, orgId: string, kind: DocumentKind, id: string): Promise<Locked> {
  await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
  const [locked] = (await tx.$queryRaw`
    SELECT "state", "updatedAt", "legalEntityId", "numberYear", "number", "postingNo", "incomingNumber", "incomingDate" FROM "erp_documents"
    WHERE "organizationId" = ${orgId} AND "kind" = ${kind} AND "id" = ${id} FOR UPDATE`) as Locked[]
  if (!locked) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  return locked
}

/**
 * Posts the locked document as it is written now: a receipt or an «Оприходование» brings its lines onto the warehouse of
 * its head (rules B-404, B-442), a sale, a «Списание» or a «Требование-накладная» takes them off it (B-414, B-452,
 * B-461), «Ввод остатков» puts each line on the line's own warehouse (A-81), «Перемещение» takes a line off one warehouse
 * and puts it on the other in one posting (B-422), «Инвентаризация» moves nothing (B-433); a posted one is corrected by a
 * technical pair (rule D-1.3). The warehouse must be named, and the counterparty where the kind has one.
 */
async function postLocked(tx: Tx, orgId: string, userId: string, kind: DocumentKind, id: string, now: string): Promise<number> {
  if (!POSTED_KINDS.includes(kind)) throw new ErpRefusal("DOCUMENT_KIND_NOT_POSTED", 409)
  const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id } })) as HeadRow
  if (head.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
  const ownWarehouse = LINE_FORM[kind] === "cost"
  if (WITH_COUNTERPARTY.includes(kind) && !head.counterpartyId) throw new ErpRefusal("REQUIRED", 400, { field: "counterpartyId" })
  // «Поле «Договор» не заполнено» (rule A-59): the debt stands on a contract, be it «Без договора».
  if (WITH_COUNTERPARTY.includes(kind) && !head.contractId) throw new ErpRefusal("REQUIRED", 400, { field: "contractId" })
  const services = isServices(kind, head.operation as Operation | null)
  if (kind === "transfer" && !head.toWarehouseId) throw new ErpRefusal("REQUIRED", 400, { field: "toWarehouseId" })
  if (WITHOUT_MOVES.includes(kind)) {
    await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "posted", updatedAt: new Date() } })
    return head.postingNo
  }
  const direction = STOCK_DIRECTION[kind]
  if (!direction) throw new ErpRefusal("DOCUMENT_KIND_NOT_POSTED", 409)
  // The invoice of a sale is held while the sale is posted: deleted at the same moment it would pass the check that keeps it.
  if (head.invoiceId) await tx.$queryRaw`SELECT 1 AS "held" FROM "invoices" WHERE "organizationId" = ${orgId} AND "id" = ${head.invoiceId} FOR KEY SHARE`
  // What was paid for it in the CRM before is an advance of the buyer first (rule CH-08).
  if (kind === "sale" && head.invoiceId) await refuseUntakenPayments(tx, orgId, head.invoiceId)
  const lines: { itemId: string; quantity: unknown; warehouseId: string | null; vatRate: string; vat: unknown; total: unknown; costAccount: string | null; costItemId: string | null; intoPrice: boolean; currencyAmount: unknown }[] = await tx.erpDocumentLine.findMany({
    where: { organizationId: orgId, documentId: id }, orderBy: { lineNo: "asc" },
    select: { itemId: true, quantity: true, warehouseId: true, vatRate: true, vat: true, total: true, costAccount: true, costItemId: true, intoPrice: true, currencyAmount: true },
  })
  const date = wallClock(head.date)
  const ofService = MIXED_KINDS.includes(kind) ? await servicesAmong(tx, orgId, lines.map((line) => line.itemId)) : new Set<string>()
  const isGoods = (line: { itemId: string }) => !ofService.has(line.itemId)
  // Services alone leave no warehouse (rule B-905).
  if (!ownWarehouse && !services && !head.warehouseId && !(lines.length && !lines.some(isGoods))) throw new ErpRefusal("REQUIRED", 400, { field: "warehouseId" })
  // «Цена» of what was found (rule B-112): without one the goods would be sold as if they cost nothing.
  if (kind === "surplus" && carriesCost(await readCostFrom(tx, orgId), kind, date)) {
    const free = lines.filter((line) => toUnits(String(line.total), SCALE.money) <= 0n).map((line) => line.itemId)
    if (free.length) throw new ErpRefusal("PRICE_REQUIRED", 409, { items: free.slice(0, 20) })
  }
  // «Поступление услуг без строк» is not written any more: a service has its line and its cost (rule CH-09).
  if (services && !lines.length) throw new ErpRefusal("REQUIRED", 400, { field: "lines" })
  // Where a service beside the goods goes is asked, never guessed; into the price — of goods that have one (rules B-906, B-907).
  if (kind === "receipt" && !services) {
    const unsaid = lines.findIndex((line) => !isGoods(line) && !line.intoPrice && !line.costAccount)
    if (unsaid >= 0) throw new ErpRefusal("LINE_PROBLEM", 400, { line: unsaid + 1, field: "costAccount", problem: "required" })
  }
  const shares = kind === "receipt" && !services ? sharesOf(lines, (line) => isGoods(line), (line) => netOf(line, head.vatInCost)) : null
  const wanted: StockLine[] = services ? [] : lines.flatMap((line, index) => {
    if (!isGoods(line)) return []
    const move = {
      legalEntityId: head.legalEntityId, itemId: line.itemId, warehouseId: (ownWarehouse ? line.warehouseId : head.warehouseId) as string,
      date, direction, quantity: decimal(line.quantity, SCALE.quantity), lineNo: index + 1,
    }
    return kind === "transfer" ? [move, { ...move, warehouseId: head.toWarehouseId as string, direction: "in" as const }] : [move]
  })
  // «Поступление» says the goods, their VAT, the debt and «начислено» in the same transaction, «Реализация» its revenue,
  // its VAT and the customer's debt, by the policy of its own day (rules P-01, P-02, R-01, D-1.2, C-01, C-01a, C-03, A-16).
  const party = head.counterpartyId && head.contractId ? { id, legalEntityId: head.legalEntityId, counterpartyId: head.counterpartyId, contractId: head.contractId, date } : null
  const summed = lines.map((line, index) => ({
    itemId: line.itemId, quantity: decimal(line.quantity, SCALE.quantity), vatRate: line.vatRate, total: decimal(line.total, SCALE.money), vatEntry: decimal(decimal(line.vat, SCALE.lineVat), SCALE.money),
    ...(services || (kind === "receipt" && !isGoods(line) && !line.intoPrice) ? { cost: { account: line.costAccount ?? "", costItemId: line.costItemId ?? "" } } : {}),
    ...(line.intoPrice ? { intoGoods: true } : {}), ...(shares?.[index] ? { extra: shares[index] } : {}),
  }))
  const side = kind === "receipt" ? "supplier" : "customer"
  const foreign = kind === "receipt" && isForeign(head.currency)
  const advances = party && hasTerm(kind) && !foreign ? await advancesOf(tx, orgId, side, { ...party, number: head.number }, head.advanceMode, fromUnits(summed.reduce((sum, line) => sum + toUnits(line.total, SCALE.money), 0n), SCALE.money)) : undefined
  const money = party && foreign ? await receiptInCurrency(tx, orgId, head, party, withServicesInside(summed.map((line, index) => ({ itemId: line.itemId, amount: line.total, currencyAmount: decimal(lines[index].currencyAmount, SCALE.money), cost: line.cost })), lines, isGoods))
    : party && kind === "receipt" ? purchaseMoney(party, summed, advances, head.vatInCost)
    : party && kind === "sale" ? saleMoney(party, summed, await saleVatMode(tx, orgId, head.legalEntityId, date.slice(0, 10)), advances)
      : NO_MONEY
  /** The account the document names for the other side: its own, a line's with the tick, 000 for an opening stock. */
  const placeOf = (line: { costAccount: string | null; costItemId: string | null }) => {
    if (kind === "opening") return { account: OPENING_ACCOUNT, costItemId: "" }
    const { costAccount, costItemId } = head.costAccountsInLines ? line : { costAccount: head.costAccount, costItemId: head.costItemId ?? head.otherIncomeId }
    return { account: costAccount ?? "", costItemId: costItemId ?? "" }
  }
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: head.postingNo, date, kind: kind === "opening" ? "opening" : "regular" }, wanted, now, money, {
    document: { id, kind, legalEntityId: head.legalEntityId, date },
    // Without VAT: «Сумма» of a receipt less its VAT, «Сумма» of what was found, «Стоимость» of the opening stock.
    lines: services ? [] : lines.flatMap((line, index) => (isGoods(line) ? [{ itemId: line.itemId, quantity: decimal(line.quantity, SCALE.quantity), amount: added([netOf(line, head.vatInCost), shares?.[index] ?? "0"]), ...placeOf(line) }] : [])),
  })
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "posted", postingNo, updatedAt: new Date() } })
  if (kind === "receipt") await syncOrderOfReceipt(tx, orgId, id, userId)
  return postingNo
}

async function servicesAmong(db: Tx, orgId: string, itemIds: readonly string[]): Promise<Set<string>> {
  const rows: { id: string }[] = itemIds.length ? await db.product.findMany({ where: { organizationId: orgId, id: { in: [...new Set(itemIds)] }, erpKind: "services" }, select: { id: true } }) : []
  return new Set(rows.map((row) => row.id))
}
/** What the services «Malın qiymətinə» put on each line of goods, by what the goods cost (rule B-907); null — there are none. */
function sharesOf<L extends { intoPrice: boolean }>(lines: readonly L[], isGoods: (line: L) => boolean, worth: (line: L) => string): (string | null)[] | null {
  const inside = lines.filter((line) => line.intoPrice)
  if (!/[1-9]/.test(added(inside.map(worth)))) return null
  const goods = lines.filter(isGoods), parts = divided(added(inside.map(worth)), goods.map((line) => ({ quantity: "0", amount: worth(line) })), "sum")
  if (!parts) throw new ErpRefusal("LINE_PROBLEM", 400, { line: lines.findIndex((line) => line.intoPrice) + 1, field: "intoPrice", problem: "noGoods" })
  return lines.map((line) => (isGoods(line) ? parts[goods.indexOf(line)] : null))
}
/** The same of a receipt in currency: the goods take the service in manats and in its currency, and the service is no line of its own. */
function withServicesInside(money: readonly CurrencyInvoiceLine[], lines: readonly { itemId: string; intoPrice: boolean }[], isGoods: (line: { itemId: string }) => boolean): CurrencyInvoiceLine[] {
  const both = money.map((line, index) => ({ ...line, intoPrice: lines[index].intoPrice }))
  const manats = sharesOf(both, isGoods, (line) => line.amount), own = sharesOf(both, isGoods, (line) => line.currencyAmount)
  return both.flatMap(({ intoPrice, ...line }, index) => (intoPrice ? [] : [{ ...line, amount: added([line.amount, manats?.[index] ?? "0"]), currencyAmount: added([line.currencyAmount, own?.[index] ?? "0"]) }]))
}

/** A receipt in currency: the advances it takes are the ones paid in it, and each of them comes to the rate of the receipt first (rules D-13.3, D-13.4). */
async function receiptInCurrency(tx: Tx, orgId: string, head: HeadRow, party: { id: string; legalEntityId: string; counterpartyId: string; contractId: string; date: string }, lines: readonly CurrencyInvoiceLine[]) {
  await lockDebts(tx, orgId, [{ legalEntityId: party.legalEntityId, side: "supplier", counterpartyId: party.counterpartyId }])
  const held = head.advanceMode === "none" ? [] : await heldDebts(tx, orgId, party.legalEntityId, { id: party.id, date: party.date }, { counterpartyId: party.counterpartyId, contractId: party.contractId })
  const standing = standingInCurrency(held, head.currency).advances, named = head.advanceMode === "document" ? await namedAdvances(tx, orgId, party.id) : []
  const over = named.find((row) => toUnits(row.amount, SCALE.money) > toUnits(standing.find((one) => one.documentId === row.documentId)?.left ?? "0", SCALE.money))
  if (over) throw new ErpRefusal("ADVANCE_TOO_MUCH", 409, { field: "advances", documentId: over.documentId })
  const taken = takeAdvances(added(lines.map((line) => line.currencyAmount)), standing.map((one) => ({ documentId: one.documentId, left: one.left, vat: "0.00" })), head.advanceMode, named)
  return invoiceInCurrency({ ...party, currency: head.currency, rate: decimal(head.rate, RATE_SCALE) }, lines, taken, held)
}

/**
 * What the invoice takes of the money that came or went ahead of it (rules R-02–R-04). «По документу» takes the advances a person named, no
 * more than each had at the moment of the invoice; «Не зачитывать» takes nothing and settles nothing ahead.
 */
async function advancesOf(tx: Tx, orgId: string, side: "supplier" | "customer", head: { id: string; legalEntityId: string; counterpartyId: string; contractId: string; date: string; number: string }, mode: AdvanceMode, total: string): Promise<AdvancesTaken> {
  if (mode === "none") return { taken: [], vat: [] }
  await lockDebts(tx, orgId, [{ legalEntityId: head.legalEntityId, side, counterpartyId: head.counterpartyId }])
  const standing = await advancesAt(tx, orgId, side, head)
  if (mode === "auto") return { taken: takeAdvances(total, standing.advances, mode), vat: standing.vat }
  const rows = await namedAdvances(tx, orgId, head.id)
  const over = rows.find((row) => toUnits(row.amount, SCALE.money) > toUnits(standing.advances.find((one) => one.documentId === row.documentId)?.left ?? "0", SCALE.money))
  if (over) throw new ErpRefusal("ADVANCE_TOO_MUCH", 409, { field: "advances", documentId: over.documentId })
  const chosen = new Set(rows.map((row) => row.documentId))
  return { taken: takeAdvances(total, standing.advances, mode, rows), vat: standing.vat.filter((one) => chosen.has(one.documentId)) }
}
const namedAdvances = async (db: Tx, orgId: string, documentId: string): Promise<{ documentId: string; amount: string }[]> =>
  ((await db.erpDocumentAdvance.findMany({ where: { organizationId: orgId, documentId }, orderBy: { lineNo: "asc" } })) as { advanceDocumentId: string; amount: unknown }[]).map((row) => ({ documentId: row.advanceDocumentId, amount: decimal(row.amount, SCALE.money) }))

/** «Дата ввода остатков» was changed (rule A-78): the opening stock goes to the new day, a posted one with its quantities and its cost. */
export async function moveOpeningStock(tx: Tx, orgId: string, userId: string, id: string, date: string, now: string): Promise<void> {
  const locked = await lockDocument(tx, orgId, "opening", id)
  const year = Number(date.slice(0, 4))
  const renumber = locked.numberYear === year ? {} : { number: await nextNumber(tx, orgId, locked.legalEntityId, "opening", year), numberYear: year }
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { ...renumber, date: asWallClock(date), updatedAt: new Date() } })
  if (locked.state === "posted") await postLocked(tx, orgId, userId, "opening", id, now)
}

/** The storno of what the locked document has in force; it is left not posted (rule D-1.4). */
async function unpostLocked(tx: Tx, orgId: string, userId: string, id: string, locked: Locked, to: "draft" | "marked", now: string): Promise<number> {
  // Customs and carriage stand on the goods of the invoice: they are taken off first (card 047k).
  await refuseUnderPapers(tx, orgId, id)
  const head = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id }, select: { date: true } })) as { date: Date }
  const postingNo = await bringBookTo(tx, orgId, userId, { id, postingNo: locked.postingNo, date: wallClock(head.date) }, [], now)
  await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: to, postingNo, updatedAt: new Date() } })
  await syncOrderOfReceipt(tx, orgId, id, userId)
  return postingNo
}

/** Where each service of the receipt goes, when the one who writes it did not say: as it stood (rule B-906). */
async function keepPlaces<T extends DocumentInput>(orgId: string, input: T, id: string): Promise<T> {
  if (input.lines.every((line) => line.costAccount !== undefined || line.intoPrice !== undefined)) return input
  const { lines: stood } = await readDocument(orgId, "receipt", id), taken = new Set<number>()
  return { ...input, lines: input.lines.map((line) => {
    const at = stood.findIndex((one, index) => one.itemId === line.itemId && !taken.has(index))
    if (at >= 0) taken.add(at)
    if (at < 0 || !stood[at].service || line.costAccount !== undefined || line.intoPrice !== undefined) return line
    return { ...line, intoPrice: stood[at].intoPrice, costAccount: stood[at].costAccount || null, costItemId: stood[at].costItemId || null }
  }) }
}

/**
 * What someone who sees no sums wrote, with the sums the document has: a line keeps its item's price as it stood, a new
 * line takes the card's, and one without either waits for the accountant at zero.
 */
async function keepSums<T extends DocumentInput>(orgId: string, kind: DocumentKind, input: T, id?: string, invoiced: readonly ExpectedLine[] = []): Promise<T> {
  const form = LINE_FORM[kind]
  if (!hasSums(kind) && form !== "count") return input
  // A new receipt of an e-qaimə has the invoice's own sums: who sees none does not lose them (card 024a).
  const from: { lines: readonly { itemId: string; quantity: string; price: string; amount: string; vatRate?: VatRate; currencyPrice?: string }[]; priceMode?: PriceMode } =
    id ? await readDocument(orgId, kind, id) : { lines: invoiced.map((line) => ({ ...line, price: "0" })) }
  const items = [...new Set(input.lines.map((line) => line.itemId))]
  // What is found has no paper: whoever sees no prices finds the last purchase written for them (rule B-112).
  const card = kind === "surplus" ? await lastPrices(prisma, orgId, input.legalEntityId, items) : await pricesFor(orgId, kind, items, true, { counterpartyId: input.counterpartyId, day: input.date?.slice(0, 10) })
  const taken = new Set<number>()
  const lines = input.lines.map(({ price: _price, amount: _amount, cost: _cost, vatRate: _rate, ...line }) => {
    const at = from.lines.findIndex((one, index) => one.itemId === line.itemId && !taken.has(index))
    if (at >= 0) taken.add(at)
    const stood = at >= 0 ? from.lines[at] : null
    // A stocktaking keeps the price it has; a new line takes it from the books (countLines).
    if (form === "count") return stood && /[1-9]/.test(stood.price) ? { ...line, price: stood.price } : line
    if (form === "cost") return stood && /[1-9]/.test(stood.amount) ? { ...line, cost: stood.amount } : line
    // A sum that came before its price (an e-qaimə's) goes with the quantity: 46 of 48 pieces cost 46 of its 48 parts.
    const typed = readNumber(line.quantity)
    // Typed in currency, it stays in currency: the manats follow from the rate (card 047j).
    if (stood?.currencyPrice !== undefined) return { ...line, price: stood.currencyPrice }
    if (form === "vat" && stood && typed && (!id || sumCameFirst(stood))) {
      return { ...line, price: stood.price, amount: partOf(stood.amount, stood.quantity, typed), ...(stood.vatRate ? { vatRate: stood.vatRate } : {}) }
    }
    const price = kind === "surplus" && !/[1-9]/.test(stood?.price ?? "") ? card.get(line.itemId) : stood?.price ?? card.get(line.itemId)
    return { ...line, ...(form === "vat" ? { price: price ?? "0", ...(stood?.vatRate ? { vatRate: stood.vatRate } : {}) } : price && /[1-9]/.test(price) ? { price } : {}) }
  })
  return { ...input, lines, ...(from.priceMode ? { priceMode: from.priceMode } : {}) }
}

/**
 * Writes a document — and posts it when asked («Провести», «Провести и закрыть») or when it is posted already: a
 * posted document is corrected in the same document, its number and date stay (rule D-1.3). The first write gives it
 * its number in the same transaction. Another organization gives the document a number of its own.
 */
export async function writeDocument(orgId: string, userId: string, kind: DocumentKind, said: DocumentInput & { updatedAt?: string }, id?: string, basedOnId?: string, seesSums = true): Promise<DocumentCard> {
  const before = await pressedBefore(orgId, said.key)
  if (before) return readDocument(orgId, kind, before.documentId)
  // «Вид операции» is chosen once: a written document keeps its own.
  const operation = OPERATION_KINDS.includes(kind) ? ((id ? await operationOf(orgId, kind, id) : said.operation) ?? "goods") : undefined
  if (operation === "services" && kind !== "receipt") throw new ErpRefusal("INVALID", 400, { field: "operation" })
  const asked = { ...said, operation }
  const services = isServices(kind, operation)
  const received = kind === "receipt" && !id && asked.eqaimeId ? { id: asked.eqaimeId, ...(await answersFor(orgId, asked.eqaimeId)) } : null
  const placed = kind === "receipt" && !services && id ? await keepPlaces(orgId, asked, id) : asked
  const input = seesSums ? placed : await keepSums(orgId, kind, placed, id, received?.expected)
  const entity = await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: input.legalEntityId }, select: { id: true } })
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  if (input.warehouseId && !(await prisma.erpWarehouse.findFirst({ where: { organizationId: orgId, id: input.warehouseId }, select: { id: true } }))) {
    throw new ErpRefusal("WAREHOUSE_NOT_FOUND", 404, { field: "warehouseId" })
  }
  if (kind === "transfer" && input.toWarehouseId && !(await prisma.erpWarehouse.findFirst({ where: { organizationId: orgId, id: input.toWarehouseId }, select: { id: true } }))) {
    throw new ErpRefusal("WAREHOUSE_NOT_FOUND", 404, { field: "toWarehouseId" })
  }
  const stocktakingId = MADE_FROM_STOCKTAKING.includes(kind) ? input.stocktakingId : undefined
  if (stocktakingId && !(await readStocktaking(orgId, stocktakingId))) throw new ErpRefusal("STOCKTAKING_NOT_FOUND", 404, { field: "stocktakingId" })
  if (input.counterpartyId && !(await prisma.company.findFirst({ where: { organizationId: orgId, id: input.counterpartyId }, select: { id: true } }))) {
    throw new ErpRefusal("COUNTERPARTY_NOT_FOUND", 404, { field: "counterpartyId" })
  }
  const invoiceId = kind === "sale" ? input.invoiceId ?? null : null
  if (invoiceId && !(await prisma.invoice.findFirst({ where: { organizationId: orgId, id: invoiceId }, select: { id: true } }))) {
    throw new ErpRefusal("INVOICE_NOT_FOUND", 404, { field: "invoiceId" })
  }
  const billId = services && !id ? input.billId ?? null : null
  if (billId && !(await prisma.bill.findFirst({ where: { organizationId: orgId, id: billId }, select: { id: true } }))) throw new ErpRefusal("BILL_NOT_FOUND", 404, { field: "billId" })
  const incomingNumber = incomingNumberOf(input.incomingNumber ?? "")
  if (incomingNumber === null) throw new ErpRefusal("INCOMING_NUMBER", 400, { field: "incomingNumber" })
  const now = await organizationNow(orgId)
  const date = input.date ?? now
  const year = Number(date.slice(0, 4))
  const mode = input.priceMode ?? (await readVatCalculation(orgId))
  const [costs, contractId] = await Promise.all([costsOf(orgId, kind, input, date, id), contractOf(orgId, kind, input, id)])
  const terms = await currencyTerms(orgId, kind, input, date, contractId, id)
  const counted = await countLines(orgId, kind, terms ? { ...input, lines: input.lines.map((line) => ({ ...line, vatRate: "none" as const })) } : input, date, mode)
  const lines = terms ? linesInManats(kind, counted, terms.rate) : counted
  const due = await dueOf(orgId, kind, input, date, contractId, id)
  const fields = {
    ...due, date: asWallClock(date), priceMode: mode, comment: input.comment,
    ...(kind !== "receipt" ? {} : terms ? { currency: terms.currency, rate: terms.rate, rateByHand: terms.byHand, currencyAmount: added(lines.map((line) => line.currencyAmount ?? "0")) } : { currency: BOOKS_CURRENCY, rate: "1", rateByHand: false, currencyAmount: "0" }),
    operation: operation ?? null,
    counterpartyId: WITH_COUNTERPARTY.includes(kind) ? input.counterpartyId ?? null : null, contractId, warehouseId: LINE_FORM[kind] === "cost" || services ? null : input.warehouseId ?? null, invoiceId,
    basis: input.basis ?? "", costAccountsInLines: kind === "requisition" && input.costAccountsInLines === true,
    costAccount: costs.head.costAccount, costItemId: kind === "surplus" ? null : costs.head.costItemId, otherIncomeId: kind === "surplus" ? costs.head.costItemId : null,
    toWarehouseId: kind === "transfer" ? input.toWarehouseId ?? null : null, responsible: kind === "stocktaking" ? input.responsible ?? "" : "",
    incomingNumber, incomingDate: input.incomingDate ? new Date(`${input.incomingDate}T00:00:00.000Z`) : null,
    ...(kind === "sale" && input.signed !== undefined ? { signed: input.signed } : {}),
    ...(kind === "receipt" && input.originalReceived !== undefined ? { originalReceived: input.originalReceived } : {}),
    ...(hasTerm(kind) && input.advanceMode !== undefined ? { advanceMode: input.advanceMode } : {}),
    // In currency there is no VAT on the invoice: nothing to put anywhere.
    ...(kind !== "receipt" ? {} : terms ? { vatInCost: false } : input.vatInCost !== undefined ? { vatInCost: input.vatInCost } : id ? {} : { vatInCost: await isVatExempt(prisma, orgId, input.legalEntityId, date.slice(0, 10)) }),
  }
  const named = hasTerm(kind) && input.advanceMode !== undefined ? (input.advanceMode === "document" ? input.advances ?? [] : []) : null
  await checkNamed(orgId, named ?? [], id)

  // A «Поступление» of a supplier order: whoever waits for the goods is told once it stands.
  const tell = await orderBehind(orgId, kind === "receipt" ? id : undefined)
  let written: string
  try {
    written = await inTransaction(async (tx: Tx) => {
      let documentId: string
      let state = "draft"
      let given: Pick<Locked, "incomingNumber" | "incomingDate"> = { incomingNumber: "", incomingDate: null }
      if (!id) {
        if (received) await holdInvoice(tx, orgId, received.id)
        if (billId) await holdBill(tx, orgId, billId)
        const number = await nextNumber(tx, orgId, input.legalEntityId, kind, year)
        const row: { id: string } = await tx.erpDocument.create({
          data: { organizationId: orgId, kind, legalEntityId: input.legalEntityId, number, numberYear: year, authorId: userId, basedOnId: basedOnId ?? stocktakingId ?? null, ...fields, ...(received ? { eqaimeId: received.id, eqaimeLines: received.answers } : {}), ...(billId ? { billId } : {}) },
          select: { id: true },
        })
        documentId = row.id
        if (lines.length) await tx.erpDocumentLine.createMany({ data: lineData(orgId, documentId, lines, costs.lines) })
      } else {
        const locked = await lockDocument(tx, orgId, kind, id)
        if (input.updatedAt && locked.updatedAt.toISOString() !== input.updatedAt) throw new ErpRefusal("DOCUMENT_STALE", 409)
        state = locked.state
        given = locked
        const renumber = locked.legalEntityId !== input.legalEntityId
          ? { legalEntityId: input.legalEntityId, number: await nextNumber(tx, orgId, input.legalEntityId, kind, year), numberYear: year }
          : {}
        await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { ...renumber, ...fields, ...(stocktakingId === undefined ? {} : { basedOnId: stocktakingId }), updatedAt: new Date() } })
        await tx.erpDocumentLine.deleteMany({ where: { organizationId: orgId, documentId: id } })
        if (lines.length) await tx.erpDocumentLine.createMany({ data: lineData(orgId, id, lines, costs.lines) })
        documentId = id
      }
      if (named) {
        await tx.erpDocumentAdvance.deleteMany({ where: { organizationId: orgId, documentId } })
        if (named.length) await tx.erpDocumentAdvance.createMany({ data: named.map((one, index) => ({ organizationId: orgId, documentId, lineNo: index + 1, advanceDocumentId: one.documentId, amount: one.amount })) })
      }
      // The number of the e-qaimə, its author and the time are kept by themselves: when nothing else changed, the books
      // stay as they are — the lines in force are the same and no pair is written (rule E-06).
      if (given.incomingNumber !== incomingNumber || dayOf(given.incomingDate) !== dayOf(fields.incomingDate)) {
        await tx.erpEqaimeEntry.create({ data: { organizationId: orgId, documentId, number: incomingNumber, date: fields.incomingDate, authorId: userId } })
      }
      if (input.post || state === "posted") {
        const postingNo = await postLocked(tx, orgId, userId, kind, documentId, now)
        await keepReceipt(tx, orgId, input.key, documentId, "post", postingNo)
      }
      return documentId
    })
  } catch (error) {
    if (isPrisma(error, "P2002") && input.key) {
      const first = await pressedBefore(orgId, input.key)
      if (first) return readDocument(orgId, kind, first.documentId)
    }
    throw error
  }
  await tell(userId)
  const card = await readDocument(orgId, kind, written)
  await logAudit(orgId, id ? "update" : "create", `erp_document_${kind}`, written, card.number, {
    newValue: { legalEntityId: card.legalEntityId, date: card.date, priceMode: card.priceMode, state: card.state, lines: card.lines.length, total: card.totals.total },
    userId,
  })
  return card
}

const operationOf = async (orgId: string, kind: DocumentKind, id: string): Promise<Operation | null> => {
  const row: { operation: string | null } | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind, id }, select: { operation: true } })
  if (!row) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  return row.operation as Operation | null
}
/** The advances a person named are payments of this organization, each once. */
async function checkNamed(orgId: string, named: readonly { documentId: string; amount: string }[], id?: string) {
  if (!named.length) return
  const asked = new Set(named.map((one) => one.documentId))
  const found: { id: string }[] = await prisma.erpDocument.findMany({ where: { organizationId: orgId, id: { in: [...asked] }, kind: { in: [...MONEY_KINDS] } }, select: { id: true } })
  if (asked.size !== named.length || found.length !== asked.size || (id && asked.has(id))) throw new ErpRefusal("ADVANCE_NOT_FOUND", 404, { field: "advances" })
}

/** «Провести» from the list: the document as it is written. */
export async function postDocument(orgId: string, userId: string, kind: DocumentKind, id: string, key?: string): Promise<DocumentCard> {
  return press(orgId, userId, kind, id, key, "post", async (tx, locked, now) => {
    if (locked.state === "marked") throw new ErpRefusal("DOCUMENT_MARKED", 409)
    return postLocked(tx, orgId, userId, kind, id, now)
  })
}

/** «Отменить проведение» (rule D-1.4): the lines go out of the books by a storno; the document stays, not posted. */
export async function unpostDocument(orgId: string, userId: string, kind: DocumentKind, id: string, key?: string): Promise<DocumentCard> {
  return press(orgId, userId, kind, id, key, "unpost", async (tx, locked, now) => {
    if (locked.state !== "posted") return locked.postingNo
    return unpostLocked(tx, orgId, userId, id, locked, "draft", now)
  })
}

async function press(orgId: string, userId: string, kind: DocumentKind, id: string, key: string | undefined, action: "post" | "unpost" | "mark",
  run: (tx: Tx, locked: Locked, now: string) => Promise<number>): Promise<DocumentCard> {
  const before = await pressedBefore(orgId, key)
  if (before) return readDocument(orgId, kind, before.documentId)
  const now = await organizationNow(orgId)
  const tell = await orderBehind(orgId, kind === "receipt" ? id : undefined)
  let from = ""
  try {
    await inTransaction(async (tx: Tx) => {
      const locked = await lockDocument(tx, orgId, kind, id)
      from = locked.state
      const postingNo = await run(tx, locked, now)
      await keepReceipt(tx, orgId, key, id, action, postingNo)
    })
  } catch (error) {
    if (!(isPrisma(error, "P2002") && key)) throw error
  }
  await tell(userId)
  const card = await readDocument(orgId, kind, id)
  if (from && from !== card.state) await logAudit(orgId, "update", `erp_document_${kind}`, id, card.number, { oldValue: { state: from }, newValue: { state: card.state }, userId })
  return card
}

// «Пометить на удаление» and «Снять пометку» (rule D-1.5)

/** The mark takes the posting off first: a posted document is unposted by a storno, then marked; nothing is deleted. */
export async function markDocument(orgId: string, userId: string, kind: DocumentKind, id: string, key?: string): Promise<DocumentCard> {
  return press(orgId, userId, kind, id, key, "mark", async (tx, locked, now) => {
    if (locked.state === "posted") return unpostLocked(tx, orgId, userId, id, locked, "marked", now)
    if (locked.state === "draft") await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "marked", updatedAt: new Date() } })
    return locked.postingNo
  })
}

/** Back to not posted. */
export async function unmarkDocument(orgId: string, userId: string, kind: DocumentKind, id: string): Promise<DocumentCard> {
  return press(orgId, userId, kind, id, undefined, "mark", async (tx, locked) => {
    if (locked.state === "marked") {
      // The invoice was free while this receipt was marked: another one may have taken it since (rule E-12v).
      const { eqaimeId } = (await tx.erpDocument.findFirst({ where: { organizationId: orgId, id }, select: { eqaimeId: true } })) as { eqaimeId: string | null }
      const other = eqaimeId ? ((await tx.erpDocument.findFirst({ where: { organizationId: orgId, eqaimeId, state: { not: "marked" }, id: { not: id } }, select: { id: true } })) as { id: string } | null) : null
      if (other) throw new ErpRefusal("EQAIME_TAKEN", 409, { documentId: other.id })
      await tx.erpDocument.updateMany({ where: { organizationId: orgId, id }, data: { state: "draft", updatedAt: new Date() } })
    }
    return locked.postingNo
  })
}

// «Создать на основании» (rule B-405) and «Подбор» (rule B-306)

/**
 * The lines of a stocktaking that differ, as the document of one side takes them: «Оприходование» the surplus at the
 * price of the line (rule B-435a), «Списание» the shortage (rule B-434).
 */
function deviations(lines: readonly DocumentLine[], target: DocumentKind): { itemId: string; quantity: string; price?: string }[] {
  return lines.flatMap((line) => {
    const deviation = deviationOf(line.quantity, line.accounted ?? "0")
    const short = deviation.startsWith("-")
    if (!/[1-9]/.test(deviation) || short !== (target === "writeoff")) return []
    return [{ itemId: line.itemId, quantity: short ? deviation.slice(1) : deviation, ...(!short && /[1-9]/.test(line.price) ? { price: line.price } : {}) }]
  })
}
/** «İnventarizasiya üzrə doldurmaq» (rule B-444): the lines a stocktaking gives a document of this kind, with the names the screen shows. */
export async function fillFromStocktaking(orgId: string, target: DocumentKind, id: string, seesCost: boolean): Promise<{ itemId: string; itemName: string; unit: string; quantity: string; price: string }[]> {
  if (!MADE_FROM_STOCKTAKING.includes(target)) throw new ErpRefusal("BASED_ON_UNKNOWN", 400)
  const { lines } = await readDocument(orgId, "stocktaking", id)
  const named = new Map(lines.map((line) => [line.itemId, line]))
  return deviations(lines, target).map((line) => ({ ...line, price: seesCost ? line.price ?? "" : "", itemName: named.get(line.itemId)?.itemName ?? "", unit: named.get(line.itemId)?.unit ?? "" }))
}

/** A new document of `target` made from this one: the organization, the warehouse, the price mode and the lines. */
export async function createBasedOn(orgId: string, userId: string, kind: DocumentKind, id: string, target: DocumentKind): Promise<DocumentCard> {
  if (!BASED_ON[kind].includes(target)) throw new ErpRefusal("BASED_ON_UNKNOWN", 400)
  const source = await readDocument(orgId, kind, id)
  if (isServices(kind, source.operation)) throw new ErpRefusal("BASED_ON_UNKNOWN", 400)
  if (kind === "stocktaking") {
    const lines = deviations(source.lines, target)
    if (!lines.length) throw new ErpRefusal(target === "surplus" ? "NO_SURPLUS" : "NO_SHORTAGE", 409)
    return writeDocument(orgId, userId, target, { legalEntityId: source.legalEntityId, comment: "", warehouseId: source.warehouseId, lines }, undefined, source.id)
  }
  if (kind === "transfer") {
    // The goods are where they were moved to: they are given out from there (rule B-425).
    return writeDocument(orgId, userId, target, {
      legalEntityId: source.legalEntityId, comment: "", warehouseId: source.toWarehouseId,
      lines: source.lines.map((line) => ({ itemId: line.itemId, quantity: line.quantity })),
    }, undefined, source.id)
  }
  // What came with the goods stays with them: a carriage is neither moved nor sold on.
  const goods = source.lines.filter((line) => !line.service)
  // A sale takes the item's own price; a transfer the price the goods came at.
  const prices = target === "sale"
    ? await salePrices(orgId, [...new Set(goods.map((line) => line.itemId))], {})
    : new Map<string, string>()
  return writeDocument(orgId, userId, target, {
    legalEntityId: source.legalEntityId, priceMode: source.priceMode, comment: "", warehouseId: source.warehouseId,
    lines: goods.map((line) => ({ itemId: line.itemId, quantity: line.quantity, price: target === "sale" ? prices.get(line.itemId) ?? "0" : line.price, vatRate: line.vatRate })),
  }, undefined, source.id)
}

/** «Подбор»: items found by name or article with what is on the warehouse at the document's date. */
export async function pickItems(orgId: string, kind: DocumentKind, place: { legalEntityId: string; warehouseId: string; at: string }, search: string, seesCost: boolean): Promise<{ id: string; name: string; unit: string; vatRate: VatRate | null; stock: string; price: string }[]> {
  const words = fold(search)
  const rows: { id: string; name: string; sku: string | null; unit: string | null; erpKind: string | null }[] = await prisma.product.findMany({
    where: { organizationId: orgId, isActive: true, OR: [{ erpKind: null }, { erpKind: { not: "services" } }] },
    select: { id: true, name: true, sku: true, unit: true, erpKind: true },
    orderBy: { name: "asc" },
    take: 2000,
  })
  const found = rows.filter((row) => !words || fold(row.name).includes(words) || fold(row.sku ?? "").includes(words)).slice(0, 50)
  const ids = found.map((row) => row.id)
  const [stock, rates, prices] = await Promise.all([
    stockOn(prisma, orgId, place, ids),
    ratesFor(orgId, kind, place.legalEntityId, ids, place.at.slice(0, 10)),
    pricesFor(orgId, kind, ids, seesCost, { day: place.at.slice(0, 10), legalEntityId: place.legalEntityId }),
  ])
  return found.map((row) => ({ id: row.id, name: row.name, unit: row.unit ?? "", vatRate: rates.get(row.id) ?? null, stock: stock.get(row.id) ?? "0.000", price: prices.get(row.id) ?? "" }))
}

/** The rows of a table of the opening stock, found in «Номенклатура» and «Склады» (rule A-82): nothing is written. */
export async function readOpeningRows(orgId: string, rows: readonly { row: number; values: Record<string, string> }[]): Promise<{ lines: OpeningLine[]; bad: BadRow[] }> {
  const [items, warehouses] = await Promise.all([
    prisma.product.findMany({ where: { organizationId: orgId, isActive: true }, select: { id: true, name: true, sku: true, unit: true, erpKind: true } }) as Promise<{ id: string; name: string; sku: string | null; unit: string | null; erpKind: string | null }[]>,
    prisma.erpWarehouse.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
  ])
  return openingLines(rows, items.map((item) => ({ id: item.id, name: item.name, sku: item.sku ?? "", unit: item.unit ?? "", service: item.erpKind === "services" })), warehouses)
}

/** «Anbarda qalıqlar üzrə doldurmaq» (rule B-435): every item the warehouse holds at the document's date, with how much and what a unit costs (rule B-435a) — a line for each of its accounts. */
export async function warehouseStock(orgId: string, place: { legalEntityId: string; warehouseId: string; at: string }, seesCost: boolean): Promise<{ itemId: string; itemName: string; unit: string; quantity: string; account: string; price: string }[]> {
  const stock = await stockByAccount(orgId, place)
  const held = [...new Set(stock.map((one) => one.itemId))]
  const [items, costs] = await Promise.all([itemsOf(orgId, held), seesCost ? unitCosts(prisma, orgId, { legalEntityId: place.legalEntityId, date: place.at }, held) : new Map<string, string>()])
  return stock.map(({ itemId, quantity, account }) => ({ itemId, price: costs.get(itemId) ?? "", itemName: items.get(itemId)?.name ?? "", unit: items.get(itemId)?.unit ?? "", quantity, account }))
    .sort((a, b) => a.itemName.localeCompare(b.itemName, "az") || (a.account < b.account ? -1 : a.account > b.account ? 1 : 0))
}
