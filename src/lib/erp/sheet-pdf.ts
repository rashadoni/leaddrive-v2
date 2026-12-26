/** A printed page of the books: its edges, its type and a cell of a table — shared by the cash book and the sheets of a document (ERP card 037). */
import jsPDF from "jspdf"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"

export const MARGIN = 14
export const LINE = 3.9
export const PAD = 1.6
export type Align = "left" | "center" | "right"

export function pdfPage(orientation: "portrait" | "landscape" = "portrait") {
  const doc = new jsPDF({ orientation, unit: "mm", format: "a4", compress: true })
  const font = registerUnicodeFont(doc)
  doc.setDrawColor(150, 143, 136)
  doc.setLineWidth(0.2)
  const bold = (on: boolean) => { doc.setFont(font, on ? "bold" : "normal") }
  const wrap = (text: string, room: number): string[] => (text ? (doc.splitTextToSize(text, room) as string[]) : [""])
  return {
    doc, bold, wrap, width: doc.internal.pageSize.getWidth() - 2 * MARGIN, bottom: doc.internal.pageSize.getHeight() - MARGIN,
    /** Lines one under another; gives where the next one would stand. */
    text: (lines: readonly string[], x: number, y: number, align: Align = "left", step = LINE + 0.6) => { lines.forEach((line, index) => doc.text(line, x, y + index * step, { align })); return y + lines.length * step },
    /** A row of a table with its frame: every cell wraps, the tallest gives the height. */
    row: (x: number, y: number, widths: readonly number[], texts: readonly string[], aligns: readonly Align[]) => {
      const cells = texts.map((one, index) => wrap(one, widths[index] - 2 * PAD))
      const height = Math.max(...cells.map((one) => one.length)) * LINE + 2 * PAD
      let at = x
      cells.forEach((lines, index) => {
        const room = widths[index]
        doc.rect(at, y, room, height)
        const stand = aligns[index] === "left" ? at + PAD : aligns[index] === "right" ? at + room - PAD : at + room / 2
        lines.forEach((line, turn) => doc.text(line, stand, y + PAD + LINE * (turn + 0.72), { align: aligns[index] }))
        at += room
      })
      return height
    },
    height: (widths: readonly number[], texts: readonly string[]) => Math.max(...texts.map((one, index) => wrap(one, widths[index] - 2 * PAD).length)) * LINE + 2 * PAD,
    bytes: () => new Uint8Array(doc.output("arraybuffer")),
  }
}
export type PdfPage = ReturnType<typeof pdfPage>
