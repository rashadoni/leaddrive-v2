import type { NextRequest } from "next/server"
import { createTranslator } from "next-intl"
import { buildXlsxWorkbook, contentDispositionAttachment } from "@/lib/export/tabular"
import type { LedgerWords } from "@/lib/erp/ledger-sheet"
import { fileRows, fullLabel, type Sheet, type Words } from "@/lib/erp/report-sheet"

/** The words of a report for its file: the language of the reader's interface. */
export async function reportWords(req: NextRequest): Promise<{ locale: string; t: Words; ledger: LedgerWords }> {
  const cookie = req.cookies.get("NEXT_LOCALE")?.value
  const locale = cookie === "ru" || cookie === "en" ? cookie : "az"
  const messages = (await import(`../../../messages/${locale}.json`)).default
  const of = (namespace: string) => createTranslator({ locale, messages, namespace }) as unknown as Words
  const [t, about] = [of("erpReports"), of("erpChart.subkonto")]
  return { locale, t, ledger: { t, about: (kind) => about(kind) } }
}

/** A sheet as an Excel file. The path that gives it ends with `/export`: a reviewer under the NDA takes no files. */
export async function sheetFile(sheet: Sheet, name: string): Promise<Response> {
  const workbook = buildXlsxWorkbook([{ name: sheet.title, headers: sheet.columns.map(fullLabel), rows: fileRows(sheet) }])
  return new Response(new Uint8Array(Buffer.from(await workbook.xlsx.writeBuffer())), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": contentDispositionAttachment(name),
      "Cache-Control": "private, no-store",
    },
  })
}
