/**
 * The reports of the warehouse (ERP cards 019, 028; rules B-801–B-807): «Остатки товаров» on a date, «Ведомость по
 * товарам на складах», «Движение товаров» in sums and «Контроль отрицательных остатков» for a period, «Сверка остатков
 * оперативного учета и себестоимости» on a date. Pure: the store reads the books, the screen, the print and the file
 * show what is counted here. The cost is one for the organization; the sum of a warehouse is what its own documents
 * brought and took.
 */
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"

export const STOCK_REPORTS = ["stock", "turnover", "movement", "negative", "check"] as const
export type StockReport = (typeof STOCK_REPORTS)[number]
/** Reports «На дату», without a start. */
export const onDate = (report: StockReport) => report === "stock" || report === "check"
/** Reports that are of sums, or of what the sums are counted from: for whoever sees them (`cost` of lib/erp/access.ts). */
export const ofSums = (report: StockReport) => report === "movement" || report === "check"
export const isStockReport = (text: string): text is StockReport => (STOCK_REPORTS as readonly string[]).includes(text)

export const REPORT_DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
/** «Период» of a report; «На дату» is a period that ends on it and has no start. */
export interface ReportPeriod { from: string | null; to: string }

const dayNumber = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)))
const DAY = 86_400_000
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)
/** A day that is on the calendar: «2026-02-30» is not. */
export const isDay = (text: string) => REPORT_DAY.test(text) && dayOf(dayNumber(text)) === text

/**
 * What a report opens with, as the program does: «Остатки товаров» — today, the storekeeper's statement — this week,
 * «Движение товаров» and «Контроль отрицательных остатков» — this month.
 */
export function defaultPeriod(report: StockReport, today: string): ReportPeriod {
  if (onDate(report)) return { from: null, to: today }
  if (report === "turnover") {
    const at = dayNumber(today)
    const monday = at - ((new Date(at).getUTCDay() + 6) % 7) * DAY
    return { from: dayOf(monday), to: dayOf(monday + 6 * DAY) }
  }
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
  return { from: `${today.slice(0, 8)}01`, to: dayOf(Date.UTC(year, month, 0)) }
}

/** The period as the address gives it: null — not a period. */
export function readPeriod(report: StockReport, params: URLSearchParams): ReportPeriod | null {
  const to = params.get(onDate(report) ? "date" : "to") ?? ""
  if (!isDay(to)) return null
  if (onDate(report)) return { from: null, to }
  const from = params.get("from") ?? ""
  return isDay(from) && from <= to ? { from, to } : null
}

/** What the book says of an item on a warehouse: before the period, «Приход» and «Расход» of the period. */
export interface PlaceSums { warehouseId: string; warehouseName: string; itemId: string; itemName: string; unit: string; opening: string; income: string; expense: string; /** «Счёт», where a report has it. */ account?: string }
/** The same in money, by the entries on the accounts of goods; an entry written by hand has no warehouse and brings its quantity along. */
export interface GoodsSums extends PlaceSums { account: string; pieces: string }
/** What one document did there. */
export interface DocumentSums { warehouseId: string; itemId: string; documentId: string; kind: string; number: string; date: string; income: string; expense: string }

export interface Turnover { opening: string; income: string; expense: string; closing: string }
export interface DocumentRow extends Turnover { documentId: string; kind: string; number: string; date: string }
/** `amount` — «Сумма» of «Остатки товаров», where the person sees it. */
export interface ItemRow extends Turnover { itemId: string; itemName: string; unit: string; documents: DocumentRow[]; amount?: string }
export interface WarehouseRows extends Turnover { warehouseId: string; warehouseName: string; items: ItemRow[]; amount?: string }

const units = (text: string) => toUnits(text, SCALE.quantity)
const text = (value: bigint) => fromUnits(value, SCALE.quantity)
const cents = (amount: string) => toUnits(amount, SCALE.money)
const money = (value: bigint) => fromUnits(value, SCALE.money)
const turnover = (opening: bigint, income: bigint, expense: bigint): Turnover =>
  ({ opening: text(opening), income: text(income), expense: text(expense), closing: text(opening + income - expense) })
const byName = <T>(name: (row: T) => string, id: (row: T) => string) => (a: T, b: T) => name(a).localeCompare(name(b), "az") || (id(a) < id(b) ? -1 : 1)

/**
 * Warehouse → item → document (rule B-803): «Начальный остаток», «Приход», «Расход», «Конечный остаток»; a document's row
 * holds the stock before it and after it. An item that had nothing and moved nothing has no row.
 */
export function warehouseTurnover(places: readonly PlaceSums[], documents: readonly DocumentSums[] = []): WarehouseRows[] {
  const moved = new Map<string, DocumentSums[]>()
  for (const one of documents) {
    const key = `${one.warehouseId}|${one.itemId}`
    moved.set(key, [...(moved.get(key) ?? []), one])
  }
  const warehouses = new Map<string, { name: string; items: ItemRow[]; opening: bigint; income: bigint; expense: bigint }>()
  for (const place of places) {
    const [opening, income, expense] = [units(place.opening), units(place.income), units(place.expense)]
    if (opening === 0n && income === 0n && expense === 0n) continue
    let running = opening
    // At one moment what comes stands before what leaves, as the check of the stock counts it.
    const rows = [...(moved.get(`${place.warehouseId}|${place.itemId}`) ?? [])]
      .sort((a, b) => {
        if (a.date !== b.date) return a.date < b.date ? -1 : 1
        const [left, right] = [units(a.expense) - units(a.income), units(b.expense) - units(b.income)]
        return left < right ? -1 : left > right ? 1 : 0
      })
      .map((one): DocumentRow => {
        const row = turnover(running, units(one.income), units(one.expense))
        running = units(row.closing)
        return { ...row, documentId: one.documentId, kind: one.kind, number: one.number, date: one.date }
      })
    const warehouse = warehouses.get(place.warehouseId) ?? { name: place.warehouseName, items: [], opening: 0n, income: 0n, expense: 0n }
    warehouse.items.push({ ...turnover(opening, income, expense), itemId: place.itemId, itemName: place.itemName, unit: place.unit, documents: rows })
    warehouse.opening += opening
    warehouse.income += income
    warehouse.expense += expense
    warehouses.set(place.warehouseId, warehouse)
  }
  return [...warehouses.entries()]
    .map(([warehouseId, one]) => ({
      ...turnover(one.opening, one.income, one.expense), warehouseId, warehouseName: one.name,
      items: one.items.sort(byName((row) => row.itemName, (row) => row.itemId)),
    }))
    .sort(byName((row) => row.warehouseName, (row) => row.warehouseId))
}

/** «Остатки товаров» (rule B-802): warehouse → item with what is there on the date, and for how much; nothing there — no row. */
export function stockOnDate(places: readonly PlaceSums[], sums: readonly GoodsSums[] | null = null): WarehouseRows[] {
  if (!sums) {
    return warehouseTurnover(places)
      .map((warehouse) => ({ ...warehouse, items: warehouse.items.filter((item) => units(item.closing) !== 0n) }))
      .filter((warehouse) => warehouse.items.length > 0)
  }
  const amounts = new Map<string, bigint>()
  for (const one of sums) amounts.set(`${one.warehouseId}|${one.itemId}`, (amounts.get(`${one.warehouseId}|${one.itemId}`) ?? 0n) + cents(one.opening) + cents(one.income) - cents(one.expense))
  // What was written by hand stands on no warehouse; a warehouse may keep a sum with no goods left, or goods with no sum.
  const byHand = sums.map((one): PlaceSums => ({ ...one, opening: "0", income: one.pieces, expense: "0" }))
  const known = new Map<string, PlaceSums>()
  for (const one of [...places, ...byHand]) {
    const key = `${one.warehouseId}|${one.itemId}`
    const before = known.get(key)
    known.set(key, before ? { ...before, income: text(units(before.income) + units(one.income)) } : one)
  }
  const warehouses = new Map<string, { name: string; items: ItemRow[]; amount: bigint; closing: bigint }>()
  for (const [key, one] of known) {
    const [closing, amount] = [units(one.opening) + units(one.income) - units(one.expense), amounts.get(key) ?? 0n]
    if (closing === 0n && amount === 0n) continue
    const warehouse = warehouses.get(one.warehouseId) ?? { name: one.warehouseName, items: [], amount: 0n, closing: 0n }
    warehouse.items.push({ ...turnover(closing, 0n, 0n), itemId: one.itemId, itemName: one.itemName, unit: one.unit, documents: [], amount: money(amount) })
    warehouse.amount += amount
    warehouse.closing += closing
    warehouses.set(one.warehouseId, warehouse)
  }
  return [...warehouses.entries()].map(([warehouseId, one]): WarehouseRows => ({
    ...turnover(one.closing, 0n, 0n), warehouseId, warehouseName: one.name, items: one.items.sort(byName((row) => row.itemName, (row) => row.itemId)), amount: money(one.amount),
  })).sort(byName((row) => row.warehouseName, (row) => row.warehouseId))
}

/** «Движение товаров» (rule B-804): an item over all the warehouses, then over each, in sums. */
export interface MovementRow { itemId: string; itemName: string; unit: string; all: Turnover; places: Record<string, Turnover> }
export interface GoodsMovement { warehouses: { id: string; name: string }[]; items: MovementRow[]; total: { all: Turnover; places: Record<string, Turnover> } }
export function goodsMovement(sums: readonly GoodsSums[]): GoodsMovement {
  type Three = [bigint, bigint, bigint]
  const plus = (a: Three | undefined, b: Three): Three => [(a?.[0] ?? 0n) + b[0], (a?.[1] ?? 0n) + b[1], (a?.[2] ?? 0n) + b[2]]
  const said = ([opening, income, expense]: Three): Turnover => ({ opening: money(opening), income: money(income), expense: money(expense), closing: money(opening + income - expense) })
  const names = new Map<string, string>()
  const items = new Map<string, { one: GoodsSums; all: Three; places: Map<string, Three> }>()
  const total = { all: [0n, 0n, 0n] as Three, places: new Map<string, Three>() }
  for (const one of sums) {
    const three: Three = [cents(one.opening), cents(one.income), cents(one.expense)]
    if (three.every((part) => part === 0n)) continue
    names.set(one.warehouseId, one.warehouseName)
    const item = items.get(one.itemId) ?? { one, all: [0n, 0n, 0n] as Three, places: new Map<string, Three>() }
    item.all = plus(item.all, three)
    item.places.set(one.warehouseId, plus(item.places.get(one.warehouseId), three))
    items.set(one.itemId, item)
    total.all = plus(total.all, three)
    total.places.set(one.warehouseId, plus(total.places.get(one.warehouseId), three))
  }
  const spread = (places: Map<string, Three>) => Object.fromEntries([...places.entries()].map(([id, three]) => [id, said(three)]))
  return {
    warehouses: [...names.entries()].map(([id, name]) => ({ id, name })).sort(byName((row) => row.name, (row) => row.id)),
    items: [...items.values()].map(({ one, all, places }) => ({ itemId: one.itemId, itemName: one.itemName, unit: one.unit, all: said(all), places: spread(places) })).sort(byName((row) => row.itemName, (row) => row.itemId)),
    total: { all: said(total.all), places: spread(total.places) },
  }
}

export interface NegativeRow { itemId: string; itemName: string; unit: string; account: string; opening: string; expense: string; closing: string }
/**
 * «Контроль отрицательных остатков» (rule B-806): the items below zero at the end of the period, each on its account.
 * The report has no column of the warehouse, so an item is asked of each warehouse by itself — a plus on one does not
 * hide a minus on another — and its row sums the warehouses where it is below zero.
 */
export function negativeStock(places: readonly PlaceSums[]): NegativeRow[] {
  const rows = new Map<string, { place: PlaceSums; opening: bigint; expense: bigint; closing: bigint }>()
  for (const place of places) {
    const [opening, expense] = [units(place.opening), units(place.expense)]
    const closing = opening + units(place.income) - expense
    if (closing >= 0n) continue
    const key = `${place.itemId}|${place.account ?? ""}`
    const before = rows.get(key)
    rows.set(key, { place, opening: (before?.opening ?? 0n) + opening, expense: (before?.expense ?? 0n) + expense, closing: (before?.closing ?? 0n) + closing })
  }
  return [...rows.values()]
    .map(({ place, opening, expense, closing }) => ({ itemId: place.itemId, itemName: place.itemName, unit: place.unit, account: place.account ?? "", opening: text(opening), expense: text(expense), closing: text(closing) }))
    // One item on two accounts: its rows stand side by side, by the account.
    .sort(byName((row) => row.itemName, (row) => `${row.itemId}|${row.account}`))
}

/** «Сверка остатков оперативного учета и себестоимости» (rule B-807): what the warehouses hold beside what the cost is kept of. */
export interface CheckRow { itemId: string; itemName: string; unit: string; stock: string; cost: string; differs: boolean }
export interface StockCheck {
  organizations: { id: string; name: string; items: CheckRow[] }[]
  /** All the items that were compared, and how many of them differ. */
  compared: number
  differ: number
  /** The totals of the books against their lines: how many do not agree. */
  totals: { quantity: number; value: number }
  /** What the goods cost by the book of the cost, and what stands on the accounts of goods. */
  book: string
  accounts: string
}
export interface CheckSums { legalEntityId: string; legalEntityName: string; itemId: string; itemName: string; unit: string; stock: string; cost: string }
export function stockCheck(sums: readonly CheckSums[], onlyDiffering: boolean, rest: Pick<StockCheck, "totals" | "book" | "accounts">): StockCheck {
  const organizations = new Map<string, { id: string; name: string; items: CheckRow[] }>()
  let differ = 0
  for (const one of sums) {
    const differs = units(one.stock) !== units(one.cost)
    if (differs) differ += 1
    if (onlyDiffering && !differs) continue
    const organization = organizations.get(one.legalEntityId) ?? { id: one.legalEntityId, name: one.legalEntityName, items: [] }
    organization.items.push({ itemId: one.itemId, itemName: one.itemName, unit: one.unit, stock: text(units(one.stock)), cost: text(units(one.cost)), differs })
    organizations.set(one.legalEntityId, organization)
  }
  return {
    ...rest, compared: sums.length, differ,
    organizations: [...organizations.values()].map((one) => ({ ...one, items: one.items.sort(byName((row) => row.itemName, (row) => row.itemId)) })).sort(byName((row) => row.name, (row) => row.id)),
  }
}
