/** A report as a file: the same columns, in the same words, on the screen's button and in the mailing. */
import ExcelJS from "exceljs"
import { createTranslator } from "next-intl"
import type { Locale } from "@/i18n/routing"
import { reportField } from "./fields"
import { COUNT_COLUMN, type ReportCell, type ReportResult } from "./run-report"

export type BuilderWords = (key: string, values?: Record<string, string | number>) => string

export async function builderWords(locale: Locale): Promise<BuilderWords> {
  const messages = (await import(`../../../messages/${locale}.json`)).default
  return createTranslator({ locale, messages, namespace: "reportBuilder" }) as unknown as BuilderWords
}

export function columnLabel(entity: string, key: string, words: BuilderWords): string {
  if (key === COUNT_COLUMN) return words("recordCount")
  return words(reportField(entity, key)?.tKey ?? "fieldCurrency")
}

const day = (value: Date) => value.toISOString().slice(0, 10)

export async function reportWorkbook(entity: string, result: ReportResult, words: BuilderWords): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet("Report")
  sheet.columns = result.columns.map((column) => ({ width: column.type === "string" ? 28 : 16 }))
  sheet.addRow(result.columns.map((column) => columnLabel(entity, column.key, words))).font = { bold: true }
  for (const row of result.rows) {
    const added = sheet.addRow(result.columns.map((column) => row[column.key] ?? null))
    result.columns.forEach((column, index) => {
      if (row[column.key] instanceof Date) added.getCell(index + 1).numFmt = "dd.mm.yyyy"
    })
  }
  if (result.truncated) sheet.addRow([words("fileTruncated", { rows: result.rows.length })]).font = { italic: true }
  return Buffer.from(await workbook.xlsx.writeBuffer())
}

export function reportCsv(entity: string, result: ReportResult, words: BuilderWords): string {
  const cell = (value: ReportCell): string => {
    if (value === null) return ""
    if (typeof value === "number") return String(value)
    // A text beginning like a formula is run by the spreadsheet that opens it: names come from outside.
    const text = value instanceof Date ? day(value) : value.replace(/^([=+\-@\t\r])/, "'$1")
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const lines = [
    result.columns.map((column) => cell(columnLabel(entity, column.key, words))).join(","),
    ...result.rows.map((row) => result.columns.map((column) => cell(row[column.key] ?? null)).join(",")),
    ...(result.truncated ? [cell(words("fileTruncated", { rows: result.rows.length }))] : []),
  ]
  // The mark tells Excel the letters are UTF-8.
  return `\uFEFF${lines.join("\r\n")}`
}
