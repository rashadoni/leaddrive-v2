/**
 * The reports of the warehouse (ERP card 019; rules B-801, B-802, B-803, B-805, B-806): «Остатки товаров» on a date,
 * «Ведомость по товарам на складах» and «Контроль отрицательных остатков» for a period. Pure: the store reads the book,
 * the screen, the print and the file show what is counted here. By quantity; the value and the accounts come with the
 * second slice.
 */
import { SCALE, fromUnits, toUnits } from "@/lib/erp/document-math"

export const STOCK_REPORTS = ["stock", "turnover", "negative"] as const
export type StockReport = (typeof STOCK_REPORTS)[number]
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
 * «Контроль отрицательных остатков» — this month.
 */
export function defaultPeriod(report: StockReport, today: string): ReportPeriod {
  if (report === "stock") return { from: null, to: today }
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
  const to = params.get(report === "stock" ? "date" : "to") ?? ""
  if (!isDay(to)) return null
  if (report === "stock") return { from: null, to }
  const from = params.get("from") ?? ""
  return isDay(from) && from <= to ? { from, to } : null
}

/** What the book says of an item on a warehouse: before the period, «Приход» and «Расход» of the period. */
export interface PlaceSums { warehouseId: string; warehouseName: string; itemId: string; itemName: string; unit: string; opening: string; income: string; expense: string }
/** What one document did there. */
export interface DocumentSums { warehouseId: string; itemId: string; documentId: string; kind: string; number: string; date: string; income: string; expense: string }

export interface Turnover { opening: string; income: string; expense: string; closing: string }
export interface DocumentRow extends Turnover { documentId: string; kind: string; number: string; date: string }
export interface ItemRow extends Turnover { itemId: string; itemName: string; unit: string; documents: DocumentRow[] }
export interface WarehouseRows extends Turnover { warehouseId: string; warehouseName: string; items: ItemRow[] }

const units = (text: string) => toUnits(text, SCALE.quantity)
const text = (value: bigint) => fromUnits(value, SCALE.quantity)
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

/** «Остатки товаров» (rule B-802): warehouse → item with what is there on the date; nothing there — no row. */
export function stockOnDate(places: readonly PlaceSums[]): WarehouseRows[] {
  return warehouseTurnover(places)
    .map((warehouse) => ({ ...warehouse, items: warehouse.items.filter((item) => units(item.closing) !== 0n) }))
    .filter((warehouse) => warehouse.items.length > 0)
}

export interface NegativeRow { itemId: string; itemName: string; unit: string; opening: string; expense: string; closing: string }
/**
 * «Контроль отрицательных остатков» (rule B-806): the items below zero at the end of the period. The report has no column
 * of the warehouse, so an item is asked of each warehouse by itself — a plus on one does not hide a minus on another —
 * and its row sums the warehouses where it is below zero.
 */
export function negativeStock(places: readonly PlaceSums[]): NegativeRow[] {
  const rows = new Map<string, { place: PlaceSums; opening: bigint; expense: bigint; closing: bigint }>()
  for (const place of places) {
    const [opening, expense] = [units(place.opening), units(place.expense)]
    const closing = opening + units(place.income) - expense
    if (closing >= 0n) continue
    const before = rows.get(place.itemId)
    rows.set(place.itemId, { place, opening: (before?.opening ?? 0n) + opening, expense: (before?.expense ?? 0n) + expense, closing: (before?.closing ?? 0n) + closing })
  }
  return [...rows.values()]
    .map(({ place, opening, expense, closing }) => ({ itemId: place.itemId, itemName: place.itemName, unit: place.unit, opening: text(opening), expense: text(expense), closing: text(closing) }))
    .sort(byName((row) => row.itemName, (row) => row.itemId))
}
