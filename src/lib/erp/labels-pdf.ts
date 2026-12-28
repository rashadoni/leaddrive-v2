/** Labels of goods as a PDF (ERP card 047e, rule B-616): the page is the label itself, so a tape printer needs no fitting; on A4 — twenty-four a sheet. */
import jsPDF from "jspdf"
import { formatFigure, SCALE } from "@/lib/erp/document-math"
import { LABEL_SIZE, type LabelPaper, type LabelRow } from "@/lib/erp/labels"
import { barsOf } from "@/lib/products/barcode"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"

/** Millimetres for each paper: the edge, the sizes of the name, of the price and of the digits, and how tall the bars may be. */
const LOOK: Record<LabelPaper, { edge: number; name: number; price: number; digits: number; bars: number }> = {
  "58x40": { edge: 3, name: 9, price: 17, digits: 8, bars: 13 }, "40x25": { edge: 2, name: 6.5, price: 11, digits: 6, bars: 8 }, a4: { edge: 4, name: 9, price: 15, digits: 7.5, bars: 11 },
}
/** Millimetres in a point of type. */
const POINT = 0.3528

export function labelsPdf(rows: readonly (Pick<LabelRow, "name" | "price" | "count"> & { code: string })[], how: { paper: LabelPaper; name: boolean; price: boolean }): Uint8Array {
  const size = LABEL_SIZE[how.paper], look = LOOK[how.paper], sheet = how.paper === "a4"
  const format: [number, number] = sheet ? [210, 297] : [size.width, size.height]
  const doc = new jsPDF({ orientation: sheet ? "portrait" : "landscape", unit: "mm", format, compress: true })
  const font = registerUnicodeFont(doc)
  const type = (points: number, bold: boolean) => { doc.setFont(font, bold ? "bold" : "normal"); doc.setFontSize(points) }
  const drawn = new Map<string, ReturnType<typeof barsOf>>()
  const one = (row: (typeof rows)[number], left: number, top: number) => {
    const room = size.width - 2 * look.edge
    let y = top + look.edge
    if (how.name) {
      type(look.name, true)
      const words = doc.splitTextToSize(row.name, room) as string[], lines = words.slice(0, 2)
      if (words.length > 2) lines[1] = `${lines[1].slice(0, -1).trimEnd()}…`
      lines.forEach((line) => { y += look.name * POINT; doc.text(line, left + look.edge, y); y += look.name * POINT * 0.2 })
    }
    const digits = top + size.height - look.edge, foot = digits - look.digits * POINT - 0.6
    const bars = drawn.get(row.code) ?? barsOf(row.code)
    drawn.set(row.code, bars)
    const priced = how.price && row.price ? look.price * POINT * 1.25 : 0
    const height = Math.max(5, Math.min(look.bars + (priced ? 0 : look.price * POINT), foot - y - priced - 1))
    if (priced) {
      const said = formatFigure(row.price!, SCALE.money), base = y + priced * 0.86
      type(look.price, true)
      doc.text(said, left + look.edge, base)
      // The type of our PDFs has no sign of the manat.
      const after = left + look.edge + doc.getTextWidth(said) + look.price * POINT * 0.25
      type(look.price * 0.5, true)
      doc.text("AZN", after, base)
    }
    // The white on both sides is a part of the code: a scanner does not read it without.
    const unit = Math.min(0.5, (room - 2) / (bars.modules + 14)), width = unit * bars.modules
    let x = left + (size.width - width) / 2
    doc.setFillColor(0, 0, 0)
    bars.widths.forEach((wide, index) => { if (index % 2 === 0) doc.rect(x, foot - height, wide * unit, height, "F"); x += wide * unit })
    type(look.digits, false)
    doc.text(row.code, left + size.width / 2, digits, { align: "center" })
  }
  let done = 0
  const each = size.columns * size.rows, gap = sheet ? (297 - size.rows * size.height) / 2 : 0
  for (const row of rows) {
    for (let copy = 0; copy < row.count; copy += 1, done += 1) {
      const at = done % each
      if (done > 0 && at === 0) doc.addPage(format, sheet ? "portrait" : "landscape")
      one(row, (at % size.columns) * size.width, gap + Math.floor(at / size.columns) * size.height)
    }
  }
  return new Uint8Array(doc.output("arraybuffer"))
}
