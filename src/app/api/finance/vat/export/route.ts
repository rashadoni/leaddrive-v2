/** GET — the month as an Excel file for checking: the form's lines, every invoice with its set-off, every receipt. */
import { NextResponse } from "next/server"
import ExcelJS from "exceljs"
import { withRlsAuth } from "@/lib/with-rls"
import { vatRoute } from "@/lib/finance/vat/http"
import { declarationRows } from "@/lib/finance/vat/rows"
import { loadVat } from "@/lib/finance/vat/store"
import ruMessages from "../../../../../../messages/ru.json"
import enMessages from "../../../../../../messages/en.json"
import azMessages from "../../../../../../messages/az.json"

const CATALOGS = { az: azMessages, ru: ruMessages, en: enMessages } as const

export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => vatRoute(orgId, async () => {
  const query = req.nextUrl.searchParams
  const { month, profile } = await loadVat(orgId, { own: query.get("own"), month: query.get("month") })
  if (!month || !profile) return NextResponse.json({ error: "NO_PROFILE", code: "NO_PROFILE" }, { status: 409 })
  const cookie = req.cookies.get("NEXT_LOCALE")?.value
  const words = CATALOGS[cookie === "ru" || cookie === "en" ? cookie : "az"].finance.vat as unknown as Record<string, Record<string, string>> & { linesNotReady: string }
  const manat = (qepik: number) => qepik / 100
  const date = (day: string) => new Date(`${day}T00:00:00.000Z`)

  const workbook = new ExcelJS.Workbook()
  const sheet = (name: string, columns: [string, number][]) => {
    const made = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] })
    made.columns = columns.map(([header, width]) => ({ header, width }))
    made.getRow(1).font = { bold: true }
    return made
  }
  const c = words.col
  const lines = sheet(words.tab.lines, [[c.line, 12], [c.what2, 60], [c.sum, 16]])
  if (!month.ready) lines.addRow(["", words.linesNotReady]).font = { bold: true, color: { argb: "FFB45309" } }
  for (const [, rows] of declarationRows(month.lines)) for (const [line, key, value] of rows) lines.addRow([line, words.line[key], manat(value)])
  lines.getColumn(3).numFmt = "#,##0.00"

  const purchases = sheet(words.tab.offset, [[c.invoice, 18], [c.dayOf, 12], [c.seller, 40], [c.vat, 14], [c.before, 16], [c.now, 16], [c.back, 16], [c.left, 14], [c.stateHead, 20]])
  for (const row of month.purchases) {
    purchases.addRow([row.serial, date(row.day), row.name, manat(row.vat), manat(row.before), manat(row.offset), manat(row.restored), manat(row.left), words.purchase[row.later ? "later" : row.state]])
  }
  const receipts = sheet(words.tab.received, [[c.customer, 40], [c.day, 12], [c.document, 40], [c.came, 16], [c.net, 16], [c.advance, 16]])
  for (const row of month.receipts) receipts.addRow([row.name, date(row.day), row.label, manat(row.amount), row.net === null ? null : manat(row.net), manat(row.advance)])
  for (const made of [purchases, receipts]) made.getColumn(2).numFmt = "dd.mm.yyyy"
  for (const n of [4, 5, 6, 7, 8]) purchases.getColumn(n).numFmt = "#,##0.00"
  for (const n of [4, 5, 6]) receipts.getColumn(n).numFmt = "#,##0.00"

  const buffer = await workbook.xlsx.writeBuffer()
  return new NextResponse(new Uint8Array(buffer as ArrayBuffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="edv_${profile.ownVoen}_${month.month}.xlsx"`,
      "Cache-Control": "private, no-store",
    },
  })
}))
