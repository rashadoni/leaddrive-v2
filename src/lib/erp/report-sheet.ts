/**
 * A report as a sheet (ERP card 019): its title, the lines under it, the columns and the rows. One sheet for the screen,
 * «Печать» and the file, so the three never say different things. The words come from the caller in the reader's language.
 */
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { documentDateText } from "@/lib/erp/documents"
import type { DocumentKind } from "@/lib/erp/documents"
import type { MissingEqaimeList } from "@/lib/erp/eqaime-store"
import type { NegativeRow, ReportPeriod, StockReport, Turnover, WarehouseRows } from "@/lib/erp/stock-reports"
import { formatDate } from "@/lib/format-date"

/** A text, a figure of a known scale, or a document that opens. */
export type SheetCell = string | { figure: string; scale: number } | { document: { kind: DocumentKind; id: string }; text: string }
/** 0 — a group (a warehouse), 1 — its row (an item), 2 — a document of the row. */
export interface SheetRow { key: string; level: 0 | 1 | 2; cells: SheetCell[]; late?: boolean }
export interface Sheet { title: string; lines: string[]; columns: { key: string; label: string; right?: boolean }[]; rows: SheetRow[] }

/** The words of a report: `erpReports` of the messages. */
export type Words = (key: string, values?: Record<string, string | number>) => string

export interface StockReportData {
  report: StockReport
  period: ReportPeriod
  /** The names of what was chosen; "" — all. */
  chosen: { organization: string; warehouse: string; item: string }
  detail: boolean
  warehouses: WarehouseRows[]
  items: NegativeRow[]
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
const turnoverCells = (row: Turnover): SheetCell[] => [quantity(row.opening), moved(row.income), moved(row.expense), quantity(row.closing)]

export function stockSheet(data: StockReportData, t: Words, locale: string): Sheet {
  const lines = [
    data.chosen.organization && t("chosen.organization", { name: data.chosen.organization }),
    data.chosen.warehouse && t("chosen.warehouse", { name: data.chosen.warehouse }),
    data.chosen.item && t("chosen.item", { name: data.chosen.item }),
  ].filter(Boolean)
  const title = t(`titles.${data.report}`, { period: periodText(data.period, locale) })
  const right = (key: string) => ({ key, label: t(`columns.${key}`), right: true })
  if (data.report === "negative") {
    return {
      title, lines, columns: [{ key: "item", label: t("columns.item") }, right("opening"), right("expense"), right("closing")],
      rows: data.items.map((item): SheetRow => ({ key: item.itemId, level: 1, cells: [named(item), quantity(item.opening), moved(item.expense), quantity(item.closing)] })),
    }
  }
  if (data.report === "stock") {
    return {
      title, lines, columns: [{ key: "warehouseItem", label: t("columns.warehouseItem") }, { key: "unit", label: t("columns.unit") }, right("quantity")],
      // The quantities of different items are not added up: a warehouse has no figure of its own until the sums come.
      rows: data.warehouses.flatMap((warehouse): SheetRow[] => [
        { key: warehouse.warehouseId, level: 0, cells: [warehouse.warehouseName, "", ""] },
        ...warehouse.items.map((item): SheetRow => ({ key: `${warehouse.warehouseId}|${item.itemId}`, level: 1, cells: [item.itemName, item.unit, quantity(item.closing)] })),
      ]),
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
          cells: [{ document: { kind: one.kind as DocumentKind, id: one.documentId }, text: documentText(one, t) }, ...turnoverCells(one)],
        })),
      ]),
    ]),
  }
}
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
/** «Печать»: the whole sheet, what is below zero in red. */
export function sheetHtml(sheet: Sheet): string {
  const row = (one: SheetRow) => `<tr class="l${one.level}">${one.cells.map((cell, index) => `<td class="${sheet.columns[index]?.right ? "r" : ""}${isNegative(cell) ? " n" : ""}">${escape(cellText(cell))}</td>`).join("")}</tr>`
  return `<style>body{font:11px/1.35 Arial,sans-serif;margin:16px}h1{font-size:16px;margin:0 0 4px}p{margin:0 0 2px}table{border-collapse:collapse;width:100%;margin-top:8px}th,td{border:1px solid #999;padding:2px 5px;text-align:left;vertical-align:top}.r{text-align:right;white-space:nowrap}.n{color:#b91c1c}.l0 td{font-weight:bold;background:#eee}.l1 td:first-child{padding-left:14px}.l2 td:first-child{padding-left:28px}thead{display:table-header-group}tr{break-inside:avoid}</style>
<h1>${escape(sheet.title)}</h1>${sheet.lines.map((line) => `<p>${escape(line)}</p>`).join("")}<table><thead><tr>${sheet.columns.map((column) => `<th class="${column.right ? "r" : ""}">${escape(column.label)}</th>`).join("")}</tr></thead><tbody>${sheet.rows.map(row).join("")}</tbody></table>`
}

/** The rows of the file: a figure is a number a table can add up, a row of a group's own stands by an indent. */
export const fileRows = (sheet: Sheet): (string | number)[][] => sheet.rows.map((row) => row.cells.map((cell, index) => {
  if (typeof cell !== "string" && "figure" in cell) return Number(cell.figure)
  return index === 0 ? `${"    ".repeat(row.level)}${cellText(cell)}` : cellText(cell)
}))
