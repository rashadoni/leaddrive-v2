import type { NextRequest } from "next/server"
import { createTranslator } from "next-intl"
import { buildXlsxWorkbook, contentDispositionAttachment } from "@/lib/export/tabular"
import { fileRows, type Sheet, type Words } from "@/lib/erp/report-sheet"

/** The words of a report for its file: the language of the reader's interface. */
export async function reportWords(req: NextRequest): Promise<{ locale: string; t: Words }> {
  const cookie = req.cookies.get("NEXT_LOCALE")?.value
  const locale = cookie === "ru" || cookie === "en" ? cookie : "az"
  const messages = (await import(`../../../messages/${locale}.json`)).default
  return { locale, t: createTranslator({ locale, messages, namespace: "erpReports" }) as unknown as Words }
}

/** A sheet as an Excel file. The path that gives it ends with `/export`: a reviewer under the NDA takes no files. */
export async function sheetFile(sheet: Sheet, name: string): Promise<Response> {
  const workbook = buildXlsxWorkbook([{ name: sheet.title, headers: sheet.columns.map((column) => column.label), rows: fileRows(sheet) }])
  return new Response(new Uint8Array(Buffer.from(await workbook.xlsx.writeBuffer())), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": contentDispositionAttachment(name),
      "Cache-Control": "private, no-store",
    },
  })
}
