/** «Бухгалтерская справка» as a PDF: an A4 sheet on its side, the table with a head on every page, the signature under it. */
import jsPDF from "jspdf"
import type { AccountingNote, NoteRow } from "@/lib/erp/accounting-note"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"

const MARGIN = 14
const LINE = 3.9
const PAD = 1.8
/** №, the three columns of each side, «Сумма», «Содержание проводки»: together the width of the sheet. */
const WIDTHS = [9, 21, 57, 21, 21, 57, 21, 28, 34]
const RIGHT = new Set([3, 6, 7])

export function accountingNotePdf(note: AccountingNote): Uint8Array {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true })
  const font = registerUnicodeFont(doc)
  const { words } = note
  const width = doc.internal.pageSize.getWidth() - 2 * MARGIN
  const bottom = doc.internal.pageSize.getHeight() - MARGIN
  const left = WIDTHS.map((_, index) => MARGIN + WIDTHS.slice(0, index).reduce((sum, one) => sum + one, 0))
  const wrap = (text: string, room: number) => (text ? (doc.splitTextToSize(text, room) as string[]) : [])
  const bold = (on: boolean) => doc.setFont(font, on ? "bold" : "normal")
  let y = MARGIN + 3

  doc.setFontSize(9)
  doc.setDrawColor(150, 143, 136)
  doc.setLineWidth(0.2)
  bold(true)
  for (const line of wrap(`${words.organization}: ${note.organization}`, width)) { doc.text(line, MARGIN, y); y += LINE + 0.4 }
  bold(false)
  for (const line of note.requisites.flatMap((one) => wrap(one, width))) { doc.text(line, MARGIN, y); y += LINE + 0.4 }
  doc.line(MARGIN, y - 1.5, MARGIN + width, y - 1.5)
  y += 7
  doc.setFontSize(13)
  bold(true)
  doc.text(note.title, MARGIN + width / 2, y, { align: "center" })
  y += 8
  doc.setFontSize(9)
  if (note.content) {
    for (const line of wrap(`${words.content}: ${note.content}`, width)) { bold(false); doc.text(line, MARGIN, y); y += LINE + 0.4 }
    y += 2
  }

  const cell = (from: number, to: number, top: number, height: number, lines: readonly string[], align: "left" | "center" | "right") => {
    const x = left[from]
    const room = left[to] + WIDTHS[to] - x
    doc.rect(x, top, room, height)
    const at = align === "left" ? x + PAD : align === "right" ? x + room - PAD : x + room / 2
    lines.forEach((line, index) => doc.text(line, at, top + PAD + LINE * (index + 0.72), { align }))
  }
  const HEAD = 6.6
  const head = () => {
    doc.setFontSize(8)
    bold(true)
    cell(0, 0, y, HEAD * 2, ["№"], "center")
    cell(1, 3, y, HEAD, [words.debit], "center")
    cell(4, 6, y, HEAD, [words.credit], "center")
    cell(7, 7, y, HEAD * 2, wrap(words.amount, WIDTHS[7] - 2 * PAD), "center")
    cell(8, 8, y, HEAD * 2, wrap(words.entryContent, WIDTHS[8] - 2 * PAD), "center")
    for (const from of [1, 4]) [words.account, words.about, words.quantity].forEach((word, index) => cell(from + index, from + index, y + HEAD, HEAD, [word], "center"))
    y += HEAD * 2
    bold(false)
  }
  const drawn = (row: NoteRow, index: number) => {
    const texts = [String(index + 1), row.debit.account, row.debit.about.join("\n"), row.debit.quantity, row.credit.account, row.credit.about.join("\n"), row.credit.quantity, row.amount, row.content]
    const lines = texts.map((text, column) => text.split("\n").flatMap((part) => wrap(part, WIDTHS[column] - 2 * PAD)))
    return { lines, height: Math.max(...lines.map((one) => one.length), 1) * LINE + 2 * PAD }
  }
  // The total and the signature stay with the last line: a page never starts with them alone.
  const TAIL = 32
  head()
  note.rows.forEach((row, index) => {
    const { lines, height } = drawn(row, index)
    if (y + height + (index === note.rows.length - 1 ? TAIL : 0) > bottom) { doc.addPage(); y = MARGIN; head() }
    lines.forEach((one, column) => cell(column, column, y, height, one, RIGHT.has(column) ? "right" : "left"))
    y += height
  })
  bold(true)
  cell(0, 6, y, HEAD, [words.total], "right")
  cell(7, 7, y, HEAD, [note.total], "right")
  cell(8, 8, y, HEAD, [], "left")
  y += HEAD + 14

  doc.setFontSize(9)
  doc.text(words.performer, MARGIN, y)
  bold(false)
  const sign = MARGIN + 34
  const name = sign + 58
  doc.line(sign, y + 1, sign + 50, y + 1)
  doc.line(name, y + 1, name + 70, y + 1)
  doc.text(wrap(note.performer, 70)[0] ?? "", name + 35, y, { align: "center" })
  doc.setFontSize(7)
  doc.setTextColor(107, 101, 94)
  doc.text(words.signature, sign + 25, y + 4.4, { align: "center" })
  doc.text(words.name, name + 35, y + 4.4, { align: "center" })
  return new Uint8Array(doc.output("arraybuffer"))
}
