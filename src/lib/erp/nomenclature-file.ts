/**
 * The table of «Загрузка данных из файла» (ERP card 012): the blank to fill in and the reading of what came back.
 * .xlsx and .csv are read; 1C also takes .xls, .ods and .mxl, which a person saves as one of these two first.
 */
import ExcelJS from "exceljs"
import { loadExcelWorkbook, valueFromCell } from "@/lib/mtm/excel-contract"
import { BLANKS, columnOf, MAX_ROWS, type BlankColumn } from "@/lib/erp/nomenclature"

export type FileCatalog = keyof typeof BLANKS
export class FileRefusal extends Error {
  constructor(readonly code: "FILE_TYPE" | "FILE_EMPTY" | "FILE_TOO_BIG" | "FILE_UNREADABLE" | "FILE_NO_COLUMNS", readonly more: Record<string, unknown> = {}) {
    super(code)
    this.name = "FileRefusal"
  }
}

/** A table of a document's lines (card 017): its name and its columns, read the same way as a directory's. */
export interface LineTable { name: string; columns: readonly BlankColumn[] }
const tableOf = (of: FileCatalog | LineTable): LineTable => (typeof of === "string" ? { name: of, columns: BLANKS[of] } : of)

/** The blank: one sheet with the columns the first version reads, the required ones in bold. */
export async function blankWorkbook(of: FileCatalog | LineTable): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = "LeadDrive"
  const table = tableOf(of)
  const sheet = workbook.addWorksheet(table.name)
  const columns = table.columns.filter((one) => one.read)
  sheet.addRow(columns.map((one) => one.key))
  columns.forEach((one, index) => {
    const cell = sheet.getRow(1).getCell(index + 1)
    cell.font = { bold: one.required }
    sheet.getColumn(index + 1).width = Math.max(14, Math.min(40, one.key.length + 6))
    // Codes and articles are text: 0012 stays 0012.
    if (["sku", "vatCode", "code"].includes(one.field ?? "")) sheet.getColumn(index + 1).numFmt = "@"
  })
  sheet.views = [{ state: "frozen", ySplit: 1 }]
  return Buffer.from(await workbook.xlsx.writeBuffer())
}

/** A CSV line by line, the way a spreadsheet saves it: comma or semicolon, quotes doubled inside quotes. */
export function csvRows(text: string): string[][] {
  const body = text.replace(/^﻿/, "")
  const firstLine = body.split(/\r?\n/, 1)[0] ?? ""
  const separator = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ","
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i]
    if (quoted) {
      if (char === '"' && body[i + 1] === '"') { cell += '"'; i += 1 }
      else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"') quoted = true
    else if (char === separator) { row.push(cell); cell = "" }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && body[i + 1] === "\n") i += 1
      row.push(cell); rows.push(row); row = []; cell = ""
    } else cell += char
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows
}

const cellText = (value: unknown) => (value === null || value === undefined ? "" : String(value).trim())

/** Every cell of the first sheet as text, line by line. */
export async function readGrid(fileName: string, bytes: Buffer): Promise<string[][]> {
  if (bytes.length === 0) throw new FileRefusal("FILE_EMPTY")
  if (/\.csv$/i.test(fileName)) return csvRows(bytes.toString("utf8"))
  if (!/\.xlsx$/i.test(fileName)) throw new FileRefusal("FILE_TYPE")
  let workbook: ExcelJS.Workbook
  try {
    workbook = await loadExcelWorkbook(bytes)
  } catch {
    throw new FileRefusal("FILE_UNREADABLE")
  }
  const sheet = workbook.worksheets[0]
  if (!sheet) throw new FileRefusal("FILE_EMPTY")
  const grid: string[][] = []
  // A report has empty lines among its own: the last line is where the sheet ends, not how many are filled.
  for (let number = 1; number <= Math.min(sheet.rowCount, MAX_ROWS * 4); number += 1) {
    const row = sheet.getRow(number)
    grid.push(Array.from({ length: row.cellCount }, (_, index) => cellText(valueFromCell(row.getCell(index + 1)))))
  }
  return grid
}

/**
 * The rows of a loaded table, by field, with their row number in the file. A header the blank does not know is
 * left out, as a column without a tick is; a table without the required columns is refused before any row.
 */
export async function readTable(of: FileCatalog | LineTable, fileName: string, bytes: Buffer): Promise<{ rows: { row: number; values: Record<string, string> }[]; ignored: string[] }> {
  const [headers = [], ...lines] = await readGrid(fileName, bytes)
  const blank = tableOf(of).columns
  const columns = headers.map((header) => columnOf(blank, header))
  const missing = blank.filter((one) => one.required && !columns.includes(one)).map((one) => one.key)
  if (missing.length > 0) throw new FileRefusal("FILE_NO_COLUMNS", { columns: missing })
  const rows = lines
    .map((line, index) => ({
      row: index + 2,
      values: Object.fromEntries(columns.flatMap((one, at) => (one?.field ? [[one.field, cellText(line[at])]] : []))),
    }))
    .filter((entry) => Object.values(entry.values).some(Boolean))
  if (rows.length === 0) throw new FileRefusal("FILE_EMPTY")
  if (rows.length > MAX_ROWS) throw new FileRefusal("FILE_TOO_BIG", { max: MAX_ROWS })
  return { rows, ignored: headers.filter((header, at) => header && !columns[at]?.field) }
}
