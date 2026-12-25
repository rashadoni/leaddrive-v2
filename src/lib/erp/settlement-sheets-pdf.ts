/** The sheets of settlement-sheets.ts drawn as PDF: the act and the correction on A4, the envelope on its own size. */
import jsPDF from "jspdf"
import type { ActHalf, ActRowText, ActSheetData, OffsetSheetData, SheetParty } from "@/lib/erp/settlement-sheets"
import type { MarkImage } from "@/lib/company-marks"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"

const MARGIN = 14
const LINE = 3.9
const PAD = 1.6

function sheet() {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true })
  const font = registerUnicodeFont(doc)
  doc.setDrawColor(150, 143, 136)
  doc.setLineWidth(0.2)
  const width = doc.internal.pageSize.getWidth() - 2 * MARGIN
  return {
    doc, width, bottom: doc.internal.pageSize.getHeight() - MARGIN,
    bold: (on: boolean) => doc.setFont(font, on ? "bold" : "normal"),
    wrap: (text: string, room: number) => (text ? (doc.splitTextToSize(text, room) as string[]) : [""]),
  }
}
type Sheet = ReturnType<typeof sheet>

function heading({ doc, width, bold, wrap }: Sheet, title: string, opening: string): number {
  let y = MARGIN + 6
  doc.setFontSize(14)
  bold(true)
  for (const line of wrap(title, width)) { doc.text(line, MARGIN + width / 2, y, { align: "center" }); y += 6 }
  y += 3
  doc.setFontSize(9)
  bold(false)
  for (const line of wrap(opening, width)) { doc.text(line, MARGIN, y); y += LINE + 0.5 }
  return y + 3
}
/** Name, requisites, «Direktor ____ (name)», «M.Y.» of both sides, side by side; kept on one page. */
function signatures({ doc, width, bottom, bold, wrap }: Sheet, from: number, parties: readonly SheetParty[], marks: { stamp: MarkImage | null; signature: MarkImage | null }) {
  const room = width / 2 - 5
  const words = parties.map((party) => ({ name: wrap(party.name, room), lines: party.requisites.flatMap((one) => wrap(one, room)) }))
  const height = Math.max(...words.map((one) => (one.name.length + one.lines.length) * (LINE + 0.4))) + 40
  let y = from + 6
  if (y + height > bottom) { doc.addPage(); y = MARGIN + 4 }
  const foot = y + height - 34
  parties.forEach((party, index) => {
    const x = MARGIN + index * (width / 2 + 5)
    let at = y
    doc.setFontSize(9)
    bold(true)
    for (const line of words[index].name) { doc.text(line, x, at); at += LINE + 0.4 }
    bold(false)
    doc.setFontSize(8)
    for (const line of words[index].lines) { doc.text(line, x, at); at += LINE + 0.4 }
    doc.setFontSize(9)
    doc.text(party.signer.position, x, foot + 8)
    doc.line(x + 22, foot + 9, x + 52, foot + 9)
    doc.text(wrap(party.signer.name, room - 54)[0] ?? "", x + 54, foot + 8)
    if (index === 0 && marks.signature) picture(doc, marks.signature, x + 24, foot - 3, 26, 12, "act-signature")
    if (index === 0 && marks.stamp) picture(doc, marks.stamp, x + 2, foot + 1, 34, 34, "act-stamp")
    else doc.text("M.Y.", x + 6, foot + 20)
  })
}
function picture(doc: jsPDF, image: MarkImage, x: number, y: number, width: number, height: number, alias: string) {
  const { width: w, height: h } = doc.getImageProperties(image.bytes)
  const scale = Math.min(width / w, height / h)
  doc.addImage(image.bytes, image.type === "png" ? "PNG" : "JPEG", x + (width - w * scale) / 2, y + (height - h * scale) / 2, w * scale, h * scale, alias, "FAST")
}

export function actPdf(data: ActSheetData): Uint8Array {
  const page = sheet()
  const { doc, width, bottom, bold, wrap } = page
  let y = heading(page, data.title, data.opening)
  const half = width / 2
  const WIDTHS = [half - 44, 22, 22]
  const cell = (x: number, room: number, top: number, height: number, lines: readonly string[], align: "left" | "center" | "right") => {
    doc.rect(x, top, room, height)
    const at = align === "left" ? x + PAD : align === "right" ? x + room - PAD : x + room / 2
    lines.forEach((line, index) => doc.text(line, at, top + PAD + LINE * (index + 0.72), { align }))
  }
  const drawn = (rows: readonly [ActRowText, ActRowText]) => {
    const texts = rows.map((row) => wrap(row.text, WIDTHS[0] - 2 * PAD))
    const height = Math.max(...texts.map((one) => one.length)) * LINE + 2 * PAD
    if (y + height > bottom) { doc.addPage(); y = MARGIN; head() }
    rows.forEach((row, index) => {
      const x = MARGIN + index * half
      cell(x, WIDTHS[0], y, height, texts[index], "left")
      cell(x + WIDTHS[0], WIDTHS[1], y, height, [row.debit], "right")
      cell(x + WIDTHS[0] + WIDTHS[1], WIDTHS[2], y, height, [row.credit], "right")
    })
    y += height
  }
  function head() {
    doc.setFontSize(8)
    bold(true)
    const names = data.halves.map((one) => wrap(one.name, half - 2 * PAD))
    const height = Math.max(...names.map((one) => one.length)) * LINE + 2 * PAD
    names.forEach((name, index) => cell(MARGIN + index * half, half, y, height, name, "center"))
    y += height
    const under = LINE + 2 * PAD
    data.halves.forEach((_, index) => ["Əməliyyat", "Debet", "Kredit"].forEach((word, at) => cell(MARGIN + index * half + WIDTHS.slice(0, at).reduce((sum, one) => sum + one, 0), WIDTHS[at], y, under, [word], "center")))
    y += under
    bold(false)
  }
  head()
  const pair = (of: (one: ActHalf) => ActRowText): [ActRowText, ActRowText] => [of(data.halves[0]), of(data.halves[1])]
  data.halves[0].rows.forEach((_, index) => drawn(pair((one) => one.rows[index])))
  bold(true)
  drawn(pair((one) => one.turnover))
  drawn(pair((one) => one.closing))
  bold(false)
  doc.setFontSize(9)
  y += 6
  const phrase = [...wrap(data.debt, width), ...wrap(data.copies, width)]
  if (y + phrase.length * (LINE + 0.6) > bottom) { doc.addPage(); y = MARGIN + 4 }
  for (const line of phrase) { doc.text(line, MARGIN, y); y += LINE + 0.6 }
  signatures(page, y, [data.ours, data.theirs], data)
  return new Uint8Array(doc.output("arraybuffer"))
}

export function offsetPdf(data: OffsetSheetData): Uint8Array {
  const page = sheet()
  const { doc, width, bottom, bold, wrap } = page
  let y = heading(page, data.title, data.opening)
  const WIDTHS = [width - 90, 58, 32]
  const row = (texts: readonly string[], center = false) => {
    const lines = texts.map((text, index) => wrap(text, WIDTHS[index] - 2 * PAD))
    const height = Math.max(...lines.map((one) => one.length)) * LINE + 2 * PAD
    if (y + height > bottom) { doc.addPage(); y = MARGIN }
    let x = MARGIN
    lines.forEach((one, index) => {
      doc.rect(x, y, WIDTHS[index], height)
      const right = index === 2 && !center
      one.forEach((line, at) => doc.text(line, center ? x + WIDTHS[index] / 2 : right ? x + WIDTHS[index] - PAD : x + PAD, y + PAD + LINE * (at + 0.72), { align: center ? "center" : right ? "right" : "left" }))
      x += WIDTHS[index]
    })
    y += height
  }
  for (const table of data.tables) {
    // The name of a table never stands alone at the foot of a page.
    if (y + 26 > bottom) { doc.addPage(); y = MARGIN + 4 }
    doc.setFontSize(10)
    bold(true)
    doc.text(table.head, MARGIN, y + 3)
    y += 6
    doc.setFontSize(8)
    row(["Sənəd", "Müqavilə", "Məbləğ, AZN"], true)
    bold(false)
    table.rows.forEach((one) => row([one.document, one.contract, one.amount]))
    bold(true)
    row(["Cəmi", "", table.total])
    bold(false)
    y += 6
  }
  doc.setFontSize(9)
  bold(true)
  if (y + 8 > bottom) { doc.addPage(); y = MARGIN + 4 }
  doc.text(data.result, MARGIN, y)
  bold(false)
  signatures(page, y + 4, [data.ours, data.theirs], { stamp: null, signature: null })
  return new Uint8Array(doc.output("arraybuffer"))
}

/** «Zərf»: a DL envelope, from whom at its top left, to whom at its right. */
export function envelopePdf(from: SheetParty, to: SheetParty): Uint8Array {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: [220, 110], compress: true })
  const font = registerUnicodeFont(doc)
  const block = (word: string, party: SheetParty, x: number, top: number, room: number, size: number) => {
    let y = top
    doc.setFont(font, "normal")
    doc.setFontSize(8)
    doc.text(word, x, y)
    y += 5
    doc.setFont(font, "bold")
    doc.setFontSize(size)
    for (const line of doc.splitTextToSize(party.name, room) as string[]) { doc.text(line, x, y); y += size * 0.45 }
    doc.setFont(font, "normal")
    doc.setFontSize(size - 1)
    for (const line of party.address ? (doc.splitTextToSize(party.address, room) as string[]) : []) { doc.text(line, x, y); y += size * 0.45 }
  }
  block("Kimdən", from, 14, 16, 85, 10)
  block("Kimə", to, 118, 62, 88, 13)
  return new Uint8Array(doc.output("arraybuffer"))
}
