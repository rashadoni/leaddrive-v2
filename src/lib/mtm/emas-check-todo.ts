/** The list «ƏMAS-da özünüz edin» as a file: HR keep it open beside the portal and go down it. */
import ExcelJS from "exceljs"
import { protectMtmExcelText } from "@/lib/mtm/excel-contract"
import type { EmasLastCheck } from "@/lib/mtm/emas-check-store"
import { EMAS_TODO_COLUMNS, emasLang, emasTodoLine } from "@/lib/mtm/emas-check-words"

export async function buildEmasTodo(check: Pick<EmasLastCheck, "todo">, asked: string): Promise<Buffer> {
  const locale = emasLang(asked), workbook = new ExcelJS.Workbook(), sheet = workbook.addWorksheet("ƏMAS")
  sheet.addRow(EMAS_TODO_COLUMNS[locale])
  sheet.getRow(1).font = { bold: true }
  for (const one of check.todo) sheet.addRow([one.name, emasTodoLine(one, locale)].map(protectMtmExcelText))
  sheet.getColumn(1).width = 34; sheet.getColumn(2).width = 70
  return Buffer.from(await workbook.xlsx.writeBuffer())
}
