/** «Kassa kitabı» as PDF (ERP card 037, rule D-40): a landscape sheet for every day with a document, two same copies beside each other. */
import { cashSheet, type CashBook, type CashSheet } from "@/lib/erp/cash-book"
import { LINE, MARGIN, PAD, pdfPage, type Align, type PdfPage } from "@/lib/erp/sheet-pdf"
import type { PrintLanguage } from "@/lib/erp/sum-words"

const GAP = 12
const ALIGNS: Align[] = ["center", "left", "center", "right", "right"]
/** What stands under the table: three lines with their signatures. */
const FOOT = 40
/** The headings are smaller than the rows: a word of theirs stands whole in its column. */
const HEAD = 6.8

export function cashBookPdf(book: CashBook, language: PrintLanguage): Uint8Array {
  const page = pdfPage("landscape")
  book.days.forEach((day, index) => {
    if (index) page.doc.addPage()
    drawDay(page, cashSheet(book, day, language))
  })
  return page.bytes()
}

function drawDay(page: PdfPage, sheet: CashSheet) {
  const { doc, width, bottom, bold, wrap } = page
  const half = (width - GAP) / 2
  const widths = [18, half - 18 - 27 - 22 - 22, 27, 22, 22]
  doc.setFontSize(HEAD)
  // The rows are laid out once: both copies break at the same row.
  const heads = page.height(widths, sheet.columns) + page.height(widths, ["1", "2", "3", "4", "5"])
  doc.setFontSize(8)
  const heights = sheet.rows.map((row) => { bold(Boolean(row.bold)); return page.height(widths, row.cells) })
  const top = MARGIN + 6
  const pages: number[][] = [[]]
  let y = top + 14 + heads
  heights.forEach((height, index) => {
    const last = index === heights.length - 1
    if (y + height + (last ? FOOT : 0) > bottom && pages[pages.length - 1].length) { pages.push([]); y = top + 14 + heads }
    pages[pages.length - 1].push(index)
    y += height
  })
  pages.forEach((rows, turn) => {
    if (turn) doc.addPage()
    for (const x of [MARGIN, MARGIN + half + GAP]) {
      let at = top
      doc.setFontSize(8)
      bold(false)
      doc.text(wrap(sheet.organization, half)[0] ?? "", x, at - 5)
      doc.setFontSize(12)
      bold(true)
      doc.text(turn ? `${sheet.title} (${sheet.more})` : sheet.title, x + half / 2, at + 3, { align: "center" })
      at += 8
      doc.setFontSize(HEAD)
      at += page.row(x, at, widths, sheet.columns, ALIGNS.map((): Align => "center"))
      doc.setFontSize(8)
      bold(false)
      at += page.row(x, at, widths, ["1", "2", "3", "4", "5"], ALIGNS.map((): Align => "center"))
      for (const index of rows) { bold(Boolean(sheet.rows[index].bold)); at += page.row(x, at, widths, sheet.rows[index].cells, ALIGNS) }
      bold(false)
      if (turn === pages.length - 1) foot(page, sheet, x, at + 8, half)
    }
    // Where the two copies are cut apart.
    doc.setLineDashPattern([1.5, 1.5], 0)
    doc.line(MARGIN + half + GAP / 2, MARGIN, MARGIN + half + GAP / 2, bottom)
    doc.setLineDashPattern([], 0)
  })
}

function foot({ doc, wrap }: PdfPage, sheet: CashSheet, x: number, from: number, room: number) {
  const sign = (word: string, name: string, y: number) => {
    doc.setFontSize(8.5)
    doc.text(word, x, y)
    doc.line(x + 26, y + 0.8, x + 60, y + 0.8)
    doc.line(x + 64, y + 0.8, x + room, y + 0.8)
    doc.text(wrap(name, room - 66)[0] ?? "", x + 65, y)
    doc.setFontSize(6.5)
    doc.text(sheet.signature, x + 43, y + 3.6, { align: "center" })
    doc.text(sheet.name, x + 64 + (room - 64) / 2, y + 3.6, { align: "center" })
  }
  sign(sheet.cashier.word, sheet.cashier.name, from)
  doc.setFontSize(8.5)
  let y = from + 10
  for (const line of wrap(sheet.checked, room - PAD)) { doc.text(line, x, y); y += LINE + 0.4 }
  sign(sheet.accountant.word, sheet.accountant.name, y + 5)
}
