/**
 * A report as a sheet (ERP cards 019, 028): its title, the lines under it, the columns and the rows. One sheet for the screen,
 * «Печать» and the file, so the three never say different things. The words come from the caller in the reader's language.
 */
import { formatFigure, fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { documentDateText } from "@/lib/erp/documents"
import type { BookKind } from "@/lib/erp/documents"
import type { MissingEqaimeList } from "@/lib/erp/eqaime-store"
import type { GoodsMovement, NegativeRow, ReportPeriod, StockCheck, StockReport, Turnover, WarehouseRows } from "@/lib/erp/stock-reports"
import { formatDate } from "@/lib/format-date"

/** A text, a figure of a known scale, or a document that opens. */
export type SheetCell = string | { figure: string; scale: number } | { document: { kind: BookKind; id: string }; text: string }
/** 0 — a group (a warehouse), 1 — its row (an item), 2 — a document of the row; deeper where a report goes deeper. `total` — «Итого». */
export interface SheetRow { key: string; level: number; cells: SheetCell[]; late?: boolean; total?: boolean }
/** `over` — the heading two or more columns stand under. */
export interface SheetColumn { key: string; label: string; right?: boolean; over?: string }
export interface Sheet { title: string; lines: string[]; columns: SheetColumn[]; rows: SheetRow[] }

/** The words of a report: `erpReports` of the messages. */
export type Words = (key: string, values?: Record<string, string | number>) => string

export interface StockReportData {
  report: StockReport
  period: ReportPeriod
  /** The names of what was chosen; "" — all. */
  chosen: { organization: string; warehouse: string; item: string; account?: string }
  detail: boolean
  /** «Остатки товаров» has «Сумма»: the cost is kept and the person sees it. */
  sums?: boolean
  warehouses: WarehouseRows[]
  items: NegativeRow[]
  movement?: GoodsMovement | null
  check?: StockCheck | null
}

export const dayText = (day: string) => day.split("-").reverse().join(".")
/** «dekabr 2026» for a whole month, «01.12.2026 – 15.12.2026» otherwise. */
export function periodText(period: ReportPeriod, locale: string): string {
  const { from, to } = period
  if (!from) return dayText(to)
  const last = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)), 0)).toISOString().slice(0, 10)
  if (from.endsWith("-01") && to === last) return formatDate(`${from}T00:00:00Z`, locale, { month: "long", year: "numeric", timeZone: "UTC" })
  return `${dayText(from)} – ${dayText(to)}`
}

const quantity = (figure: string): SheetCell => ({ figure, scale: SCALE.quantity })
/** Nothing came or left: the cell is empty, as in the program. */
const moved = (figure: string): SheetCell => (/[1-9]/.test(figure) ? quantity(figure) : "")
const sum = (figure: string): SheetCell => ({ figure, scale: SCALE.money })
const movedSum = (figure: string): SheetCell => (/[1-9]/.test(figure) ? sum(figure) : "")
const turnoverCells = (row: Turnover): SheetCell[] => [quantity(row.opening), moved(row.income), moved(row.expense), quantity(row.closing)]

export function stockSheet(data: StockReportData, t: Words, locale: string): Sheet {
  const lines = [
    data.chosen.organization && t("chosen.organization", { name: data.chosen.organization }),
    data.chosen.warehouse && t("chosen.warehouse", { name: data.chosen.warehouse }),
    data.chosen.item && t("chosen.item", { name: data.chosen.item }),
    data.chosen.account && t("chosen.account", { name: data.chosen.account }),
    data.report === "movement" && t("shown.sums"),
  ].filter((line): line is string => Boolean(line))
  const title = t(`titles.${data.report}`, { period: periodText(data.period, locale) })
  const right = (key: string) => ({ key, label: t(`columns.${key}`), right: true })
  if (data.report === "negative") {
    return {
      title, lines, columns: [{ key: "item", label: t("columns.item") }, { key: "account", label: t("columns.account") }, right("opening"), right("expense"), right("closing")],
      rows: data.items.map((item): SheetRow => ({ key: `${item.itemId}|${item.account}`, level: 1, cells: [named(item), item.account, quantity(item.opening), moved(item.expense), quantity(item.closing)] })),
    }
  }
  if (data.report === "movement") return { title, lines, ...movementRows(data.movement!, t) }
  if (data.report === "check") return { title, lines: [...lines, ...checkLines(data.check!, t)], ...checkRows(data.check!, t) }
  if (data.report === "stock") {
    return {
      title, lines, columns: [{ key: "warehouseItem", label: t("columns.warehouseItem") }, { key: "unit", label: t("columns.unit") }, right("quantity"), ...(data.sums ? [right("total")] : [])],
      // The quantities of different items are not added up: a warehouse has the figure of its sum alone, and so has «Итого».
      rows: [
        ...data.warehouses.flatMap((warehouse): SheetRow[] => [
          { key: warehouse.warehouseId, level: 0, cells: [warehouse.warehouseName || t("noWarehouse"), "", "", ...(data.sums ? [sum(warehouse.amount ?? "0")] : [])] },
          ...warehouse.items.map((item): SheetRow => ({ key: `${warehouse.warehouseId}|${item.itemId}`, level: 1, cells: [item.itemName || t("noValue"), item.unit, quantity(item.closing), ...(data.sums ? [sum(item.amount ?? "0")] : [])] })),
        ]),
        ...(data.sums && data.warehouses.length ? [{ key: "total", level: 0, total: true, cells: [t("columns.sum"), "", "", sum(fromUnits(data.warehouses.reduce((all, one) => all + toUnits(one.amount ?? "0", SCALE.money), 0n), SCALE.money))] }] : []),
      ],
    }
  }
  return {
    title, lines, columns: [{ key: "warehouseItemDocument", label: t(data.detail ? "columns.warehouseItemDocument" : "columns.warehouseItem") }, right("opening"), right("income"), right("expense"), right("closing")],
    rows: data.warehouses.flatMap((warehouse): SheetRow[] => [
      { key: warehouse.warehouseId, level: 0, cells: [warehouse.warehouseName, ...turnoverCells(warehouse)] },
      ...warehouse.items.flatMap((item): SheetRow[] => [
        { key: `${warehouse.warehouseId}|${item.itemId}`, level: 1, cells: [named(item), ...turnoverCells(item)] },
        ...item.documents.map((one): SheetRow => ({
          key: `${warehouse.warehouseId}|${item.itemId}|${one.documentId}|${one.date}`, level: 2,
          cells: [{ document: { kind: one.kind as BookKind, id: one.documentId }, text: documentText(one, t) }, ...turnoverCells(one)],
        })),
      ]),
    ]),
  }
}
/** «Движение товаров» (rule B-804): the item with its unit, the four figures over all the warehouses and the same over each. */
function movementRows({ warehouses, items, total }: GoodsMovement, t: Words): Pick<Sheet, "columns" | "rows"> {
  const none: Turnover = { opening: "", income: "", expense: "", closing: "" }
  const four = (one: Turnover): SheetCell[] => [movedSum(one.opening), movedSum(one.income), movedSum(one.expense), movedSum(one.closing)]
  const block = (key: string, over: string): SheetColumn[] => (["opening", "income", "expense", "closing"] as const).map((column) => ({ key: `${key}|${column}`, label: t(`columns.${column}`), right: true, over }))
  const cells = (all: Turnover, places: Record<string, Turnover>) => [...four(all), ...warehouses.flatMap((one) => four(places[one.id] ?? none))]
  return {
    columns: [{ key: "item", label: t("columns.itemUnit") }, ...block("all", t("columns.allWarehouses")), ...warehouses.flatMap((one) => block(one.id, one.name || t("noWarehouse")))],
    rows: [
      ...items.map((item): SheetRow => ({ key: item.itemId, level: 1, cells: [item.itemName ? named(item) : t("noValue"), ...cells(item.all, item.places)] })),
      ...(items.length ? [{ key: "total", level: 0, total: true, cells: [t("columns.sum"), ...cells(total.all, total.places)] }] : []),
    ],
  }
}
/** «Сверка остатков оперативного учета и себестоимости» (rule B-807): organization → item, and under the title what the totals say. */
function checkLines(check: StockCheck, t: Words): string[] {
  const alike = toUnits(check.book, SCALE.money) === toUnits(check.accounts, SCALE.money)
  return [
    t("check.compared", { count: check.compared, differ: check.differ }), t(check.totals.quantity ? "check.quantityBroken" : "check.quantityHolds", { count: check.totals.quantity }),
    t(check.totals.value ? "check.valueBroken" : "check.valueHolds", { count: check.totals.value }), t(alike ? "check.accountsHold" : "check.accountsDiffer", { book: formatFigure(check.book, SCALE.money), accounts: formatFigure(check.accounts, SCALE.money) }),
  ]
}
const checkRows = (check: StockCheck, t: Words): Pick<Sheet, "columns" | "rows"> => ({
  columns: [{ key: "organizationItem", label: t("columns.organizationItem") }, { key: "stock", label: t("columns.stock"), right: true }, { key: "cost", label: t("columns.cost"), right: true }],
  rows: check.organizations.flatMap((organization): SheetRow[] => [
    { key: organization.id, level: 0, cells: [organization.name, "", ""] },
    ...organization.items.map((item): SheetRow => ({ key: `${organization.id}|${item.itemId}`, level: 1, late: item.differs, cells: [named(item), quantity(item.stock), quantity(item.cost)] })),
  ]),
})
const named = (item: { itemName: string; unit: string }) => (item.unit ? `${item.itemName}, ${item.unit}` : item.itemName)
const documentText = (one: { kind: string; number: string; date: string }, t: Words) => t("document", { kind: t(`kinds.${one.kind}`), number: one.number, date: documentDateText(one.date) })

/** «Наличие e-qaimə» (rules E-03, E-04). */
export function eqaimeSheet(list: MissingEqaimeList, period: { from: string; to: string }, organization: string, t: Words): Sheet {
  const dated = period.from || period.to ? `${period.from ? dayText(period.from) : "…"} – ${period.to ? dayText(period.to) : "…"}` : t("wholeTime")
  return {
    title: t("titles.eqaime", { period: dated }),
    lines: [organization && t("chosen.organization", { name: organization }), t("eqaime.counted", { count: list.count, late: list.late })].filter(Boolean),
    columns: [
      { key: "document", label: t("columns.document") }, { key: "counterparty", label: t("columns.counterparty") }, { key: "organization", label: t("columns.organization") },
      { key: "total", label: t("columns.total"), right: true }, { key: "due", label: t("columns.due") },
    ],
    rows: list.documents.map((one): SheetRow => ({
      key: one.id, level: 1, late: one.late,
      cells: [
        { document: { kind: one.kind, id: one.id }, text: documentText(one, t) }, one.counterpartyName, one.legalEntityName,
        { figure: one.total, scale: SCALE.money }, one.late ? t("eqaime.late", { date: dayText(one.due) }) : dayText(one.due),
      ],
    })),
  }
}

export const cellText = (cell: SheetCell): string => (typeof cell === "string" ? cell : "figure" in cell ? formatFigure(cell.figure, cell.scale) : cell.text)
export const isNegative = (cell: SheetCell) => typeof cell !== "string" && "figure" in cell && cell.figure.startsWith("-")

const escape = (text: string) => text.replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]!)
/** The columns that stand side by side under one heading; a column without one stands alone. */
export function headings(columns: readonly SheetColumn[]): { label: string; span: number }[] {
  const all: { label: string; span: number }[] = []
  for (const { over = "" } of columns) { const last = all[all.length - 1]; if (over && last?.label === over) last.span += 1; else all.push({ label: over, span: 1 }) }
  return all
}
/** A heading as the file says it, where a table has one row of them. */
export const fullLabel = ({ over, label }: SheetColumn) => (over ? `${over}: ${label}` : label)

/** «Печать»: the whole sheet, what is below zero in red. */
export function sheetHtml(sheet: Sheet): string {
  const row = (one: SheetRow) => `<tr class="l${Math.min(one.level, 2)}${one.total ? " t" : ""}">${one.cells.map((cell, index) => `<td class="${sheet.columns[index]?.right ? "r" : ""}${isNegative(cell) ? " n" : ""}"${index === 0 && one.level ? ` style="padding-left:${one.level * 14}px"` : ""}>${escape(cellText(cell)).replace(/\n/g, "<br>")}</td>`).join("")}</tr>`
  const over = sheet.columns.some((column) => column.over) ? `<tr>${headings(sheet.columns).map((one) => `<th colspan="${one.span}" class="c">${escape(one.label)}</th>`).join("")}</tr>` : ""
  return `<style>body{font:11px/1.35 Arial,sans-serif;margin:16px}h1{font-size:16px;margin:0 0 4px}p{margin:0 0 2px}table{border-collapse:collapse;width:100%;margin-top:8px}th,td{border:1px solid #999;padding:2px 5px;text-align:left;vertical-align:top}.r{text-align:right;white-space:nowrap}.c{text-align:center}.n{color:#b91c1c}.l0 td,.t td{font-weight:bold;background:#eee}thead{display:table-header-group}tr{break-inside:avoid}</style>
<h1>${escape(sheet.title)}</h1>${sheet.lines.map((line) => `<p>${escape(line)}</p>`).join("")}<table><thead>${over}<tr>${sheet.columns.map((column) => `<th class="${column.right ? "r" : ""}">${escape(column.label)}</th>`).join("")}</tr></thead><tbody>${sheet.rows.map(row).join("")}</tbody></table>`
}

/** The rows of the file: a figure is a number a table can add up, a row of a group's own stands by an indent. */
export const fileRows = (sheet: Sheet): (string | number)[][] => sheet.rows.map((row) => row.cells.map((cell, index) => {
  if (typeof cell !== "string" && "figure" in cell) return Number(cell.figure)
  const text = cellText(cell)
  return index === 0 && text ? `${"    ".repeat(row.level)}${text}` : text
}))
