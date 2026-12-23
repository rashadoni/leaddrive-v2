/**
 * «Ввод остатков» of goods from a table (rule A-82, ERP card 017): the columns the table has and what each of its rows
 * becomes — a line of the document, or the reason it is not one. The organization and the date are the document's own.
 */
import { column, fold, type BlankColumn, type RowProblem } from "@/lib/erp/nomenclature"
import { readNumber } from "@/lib/erp/document-math"
import { figuresOf } from "@/lib/erp/documents"

/** The columns of the program's own form (rule A-81); «Artikul» tells apart two items of one name. */
export const OPENING_COLUMNS: readonly BlankColumn[] = [
  column("Nomenklatura", ["Номенклатура", "Item"], "item", true),
  column("Artikul", ["Артикул", "Article"], "sku"),
  column("Anbar", ["Склад", "Warehouse"], "warehouse", true),
  column("Miqdar", ["Количество", "Quantity"], "quantity", true),
  column("Dəyər", ["Стоимость", "Cost"], "cost"),
]
export const OPENING_TABLE = { name: "opening", columns: OPENING_COLUMNS } as const

export interface OpeningItem { id: string; name: string; sku: string; unit: string; service: boolean }
export interface OpeningLine { itemId: string; itemName: string; unit: string; warehouseId: string; warehouseName: string; quantity: string; cost: string }
export interface BadRow { row: number; problems: RowProblem[] }

const byKey = <T>(rows: readonly T[], key: (row: T) => string) => {
  const found = new Map<string, T[]>()
  for (const row of rows) {
    const one = fold(key(row))
    if (one) found.set(one, [...(found.get(one) ?? []), row])
  }
  return found
}

/** Each row of the table: a line, or what is wrong with it, named by its column and its number in the file. */
export function openingLines(
  rows: readonly { row: number; values: Record<string, string> }[], items: readonly OpeningItem[], warehouses: readonly { id: string; name: string }[],
): { lines: OpeningLine[]; bad: BadRow[] } {
  const byName = byKey(items, (item) => item.name)
  const bySku = byKey(items, (item) => item.sku)
  const places = byKey(warehouses, (one) => one.name)
  const lines: OpeningLine[] = []
  const bad: BadRow[] = []
  for (const { row, values } of rows) {
    const problems: RowProblem[] = []
    const { item: name = "", sku = "", warehouse: place = "", quantity = "", cost = "" } = values
    // Two items of one name are told apart by the article; an article nobody has is not guessed around.
    const named = byName.get(fold(name)) ?? []
    const found = sku ? (bySku.get(fold(sku)) ?? []).filter((item) => !name || named.includes(item)) : named
    if (!name && !sku) problems.push({ column: "Nomenklatura", problem: "required" })
    else if (found.length !== 1) problems.push({ column: sku ? "Artikul" : "Nomenklatura", problem: found.length ? "ambiguous" : "unknownItem" })
    else if (found[0].service) problems.push({ column: "Nomenklatura", problem: "service" })
    const warehouse = places.get(fold(place)) ?? []
    if (!place) problems.push({ column: "Anbar", problem: "required" })
    else if (warehouse.length !== 1) problems.push({ column: "Anbar", problem: warehouse.length ? "ambiguous" : "unknownWarehouse" })
    const figures = figuresOf("opening", { quantity, cost }, "on_top")
    if (!quantity) problems.push({ column: "Miqdar", problem: "required" })
    else if ("problem" in figures) problems.push({ column: figures.problem === "quantity" ? "Miqdar" : "Dəyər", problem: "badNumber" })
    if (problems.length || "problem" in figures) {
      bad.push({ row, problems })
      continue
    }
    const [item] = found
    lines.push({
      itemId: item.id, itemName: item.name, unit: item.unit, warehouseId: warehouse[0].id, warehouseName: warehouse[0].name,
      quantity: figures.quantity, cost: readNumber(cost) === null ? "" : figures.amount,
    })
  }
  return { lines, bad }
}
