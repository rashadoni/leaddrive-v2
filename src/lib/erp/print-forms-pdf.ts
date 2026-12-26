/** The sheets of print-forms.ts drawn as PDF (ERP card 037; rules D-41, B-901): an order of the cash desk with its stub, a goods sheet. */
import type { CashOrderSheet, GoodsSheet, PrintParty } from "@/lib/erp/print-forms"
import { LINE, MARGIN, pdfPage, type Align, type PdfPage } from "@/lib/erp/sheet-pdf"

/** A word, then its text over a line; without a text the line waits for a hand. */
function ruled({ doc, bold, wrap }: PdfPage, word: string, text: string, x: number, y: number, room: number, lead: number): number {
  doc.setFontSize(9)
  bold(false)
  doc.text(word, x, y)
  bold(true)
  const lines = wrap(text, room - lead - 2)
  lines.forEach((line, index) => { doc.text(line, x + lead + 1, y + index * (LINE + 2)); doc.line(x + lead, y + index * (LINE + 2) + 1, x + room, y + index * (LINE + 2) + 1) })
  bold(false)
  return y + lines.length * (LINE + 2) + 1.6
}
function party({ doc, bold, wrap }: PdfPage, one: PrintParty, x: number, y: number, room: number): number {
  doc.setFontSize(9.5)
  bold(true)
  let at = y
  for (const line of wrap(one.name, room)) { doc.text(line, x, at); at += LINE + 0.6 }
  bold(false)
  doc.setFontSize(8)
  for (const line of one.requisites ? wrap(one.requisites, room) : []) { doc.text(line, x, at); at += LINE + 0.2 }
  return at
}

export function cashOrderPdf(sheet: CashOrderSheet): Uint8Array {
  const page = pdfPage("portrait")
  const { doc, width, bold, wrap } = page
  const stub = sheet.stub ? 62 : 0
  const room = width - (stub ? stub + 10 : 0)
  let y = party(page, sheet.organization, MARGIN, MARGIN + 4, room) + 5
  doc.setFontSize(12)
  bold(true)
  for (const line of wrap(sheet.title, room)) { doc.text(line, MARGIN + room / 2, y, { align: "center" }); y += 5.6 }
  bold(false)
  y += 1
  const { debit, credit, amount } = sheet.accounts
  const widths = [room / 3, room / 3, room / 3]
  const center: Align[] = ["center", "center", "center"]
  doc.setFontSize(8.5)
  y += page.row(MARGIN, y, widths, [debit.word, credit.word, amount.word], center)
  bold(true)
  y += page.row(MARGIN, y, widths, [debit.code, credit.code, amount.figure], center)
  y += 8
  for (const line of sheet.lines) y = ruled(page, line.word, line.text, MARGIN, y, room, 30) + 1.4
  y += 5
  for (const one of sheet.signs) y = signature(page, one, MARGIN, y, room)

  if (sheet.stub) {
    const x = MARGIN + room + 10
    doc.setLineDashPattern([1.5, 1.5], 0)
    doc.line(x - 5, MARGIN, x - 5, Math.max(y, 130))
    doc.setLineDashPattern([], 0)
    let at = party(page, { name: sheet.organization.name, requisites: "" }, x, MARGIN + 4, stub) + 3
    doc.setFontSize(9.5)
    bold(true)
    for (const line of wrap(sheet.stub.title, stub)) { doc.text(line, x, at); at += LINE + 0.8 }
    bold(false)
    at += 3
    for (const line of sheet.lines) {
      doc.setFontSize(8)
      doc.text(line.word, x, at)
      at += LINE + 0.6
      bold(true)
      doc.setFontSize(8.5)
      for (const part of wrap(line.text, stub)) { doc.text(part, x, at); doc.line(x, at + 1, x + stub, at + 1); at += LINE + 1.4 }
      bold(false)
      at += 1
    }
    doc.setFontSize(8.5)
    doc.text(`${sheet.accounts.amount.word}: ${sheet.accounts.amount.figure}`, x, at + 1)
    doc.text(sheet.stamp, x, at + 9)
    at += 16
    for (const one of sheet.stub.signs) { doc.setFontSize(8); doc.text(one.word, x, at); doc.line(x, at + 6, x + 26, at + 6); doc.text(wrap(one.name, stub - 28)[0] ?? "", x + 28, at + 5.4); at += 12 }
  }
  return page.bytes()
}
function signature({ doc, wrap }: PdfPage, one: { word: string; name: string }, x: number, y: number, room: number): number {
  doc.setFontSize(9)
  doc.text(one.word, x, y)
  doc.line(x + 38, y + 1, x + 72, y + 1)
  doc.text(wrap(one.name, room - 76)[0] ?? "", x + 75, y)
  return y + 9
}

export function goodsPdf(sheet: GoodsSheet): Uint8Array {
  const page = pdfPage("portrait")
  const { doc, width, bottom, bold, wrap } = page
  let y = MARGIN + 6
  doc.setFontSize(14)
  bold(true)
  for (const line of wrap(sheet.title, width)) { doc.text(line, MARGIN, y); y += 6 }
  doc.line(MARGIN, y - 2, MARGIN + width, y - 2)
  y += 4
  for (const { word, party: one } of [sheet.supplier, sheet.buyer]) {
    doc.setFontSize(9)
    bold(false)
    doc.text(`${word}:`, MARGIN, y)
    y = party(page, one, MARGIN + 28, y, width - 28) + 2
  }
  y += 2
  const taken = sheet.columns.reduce((sum, one) => sum + one.width, 0)
  const widths = sheet.columns.map((one) => one.width || width - taken)
  const aligns = sheet.columns.map((one, index): Align => (one.right ? "right" : index === 1 ? "left" : "center"))
  const head = () => { doc.setFontSize(8.5); bold(true); y += page.row(MARGIN, y, widths, sheet.columns.map((one) => one.word), sheet.columns.map((): Align => "center")); bold(false) }
  head()
  for (const cells of sheet.rows) {
    if (y + page.height(widths, cells) > bottom) { doc.addPage(); y = MARGIN; doc.setFontSize(8.5); doc.text(`${sheet.title} (${sheet.more})`, MARGIN, y + 1); y += 5; head() }
    y += page.row(MARGIN, y, widths, cells, aligns)
  }
  // The totals, the sum in words and the signatures stay together.
  const words = [sheet.count, sheet.inWords].filter(Boolean).flatMap((one, index) => { doc.setFontSize(9.5); bold(index === 1); return wrap(one, width) })
  if (y + sheet.totals.length * 5 + words.length * (LINE + 1) + 32 > bottom) { doc.addPage(); y = MARGIN }
  y += 5
  doc.setFontSize(9.5)
  bold(true)
  for (const one of sheet.totals) { doc.text(`${one.word}:`, MARGIN + width - 36, y, { align: "right" }); doc.text(one.figure, MARGIN + width - 1.6, y, { align: "right" }); y += 5 }
  y += 1
  words.forEach((line, index) => { bold(index > 0); doc.text(line, MARGIN, y); y += LINE + 1.2 })
  bold(false)
  doc.line(MARGIN, y, MARGIN + width, y)
  y += 14
  doc.setFontSize(9.5)
  sheet.signs.forEach((word, index) => { const x = MARGIN + index * (width / 2 + 4); doc.text(word, x, y); doc.line(x + 26, y + 1, x + width / 2 - 4, y + 1) })
  return page.bytes()
}
