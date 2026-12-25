/**
 * The papers of leaving (src/lib/mtm/employment-exits.ts): the order, signed on its own lines; «Son haqq-hesab» — the
 * facts the accountant counts from, with the saved sums or empty lines for them —; and the handover list, to be signed by hand. And
 * «Təhvil-təslim aktı» (src/lib/mtm/employee-property.ts): the same kind of table, signed by the link.
 *
 * A table's row is never cut by the edge of a page, and the lines to sign never stand on a page alone.
 */
import { jsPDF } from "jspdf"
import { PDF_FONT, registerUnicodeFont } from "@/lib/pdf/unicode-font"
import { drawPersonnelPaper } from "@/lib/mtm/leave-order-pdf"
import type { PaperSignLine } from "@/lib/mtm/position-paper-pdf"
import type { PersonnelPaperText } from "@/lib/mtm/employee-templates"
import { BLANK, type HandoverText, type SettlementText } from "@/lib/mtm/employment-exits"
import type { PropertyActText } from "@/lib/mtm/employee-property"

const LEFT = 22, RIGHT = 188, WIDTH = RIGHT - LEFT, TOP = 24, BOTTOM = 278, CENTER = (LEFT + RIGHT) / 2

export function drawExitOrder(text: PersonnelPaperText): { bytes: Buffer; signLines: PaperSignLine[] } {
  const { bytes, signLine } = drawPersonnelPaper(text)
  return { bytes, signLines: [{ ...signLine, page: 0 }] }
}

function sheet(company: string, title: string, subject: string) {
  const doc = new jsPDF({ unit: "mm", format: "a4" })
  registerUnicodeFont(doc)
  let y = TOP
  const page = {
    doc,
    get y() { return y },
    down(height: number) { y += height },
    room(height: number) { if (y + height > BOTTOM) { doc.addPage(); y = TOP } },
    font(size: number, bold = false) { doc.setFont(PDF_FONT, bold ? "bold" : "normal"); doc.setFontSize(size) },
    wrap: (value: string, width: number) => doc.splitTextToSize(value, width) as string[],
    line(shade: number) { doc.setDrawColor(shade); doc.line(LEFT, y, RIGHT, y) },
  }
  page.font(11); const name = page.wrap(company, WIDTH); doc.text(name, CENTER, y, { align: "center" }); y += name.length * 5.4 + 3
  page.font(15, true); doc.text(title, CENTER, y, { align: "center" }); y += 6
  if (subject) { page.font(10.5); doc.text(subject, CENTER, y, { align: "center" }); y += 5 }
  y += 4
  return page
}
type Page = ReturnType<typeof sheet>
const bytesOf = (page: Page) => Buffer.from(page.doc.output("arraybuffer"))

/** Label and value, a thin line under each. */
function facts(page: Page, rows: ReadonlyArray<[string, string]>) {
  for (const [label, value] of rows) {
    page.font(10, true); const lines = page.wrap(value, WIDTH - 66)
    page.room(lines.length * 4.6 + 2.6)
    page.doc.text(lines, LEFT + 66, page.y + 4.2)
    page.font(10); page.doc.text(label, LEFT, page.y + 4.2)
    page.down(lines.length * 4.6 + 2.2); page.line(222)
  }
}
/** The same facts two to a line: the accountant's sheet stays one page. */
function pairs(page: Page, rows: ReadonlyArray<[string, string]>) {
  const half = (WIDTH - 8) / 2, label = 32
  for (let index = 0; index < rows.length; index += 2) {
    page.font(9.5, true)
    const cells = rows.slice(index, index + 2).map(([name, value]) => ({ name, lines: page.wrap(value, half - label) })), height = Math.max(...cells.map((cell) => cell.lines.length)) * 4.4 + 2.4
    page.room(height)
    cells.forEach((cell, at) => {
      const x = LEFT + at * (half + 8)
      page.font(9.5, true); page.doc.text(cell.lines, x + label, page.y + 4.2)
      page.font(9.5); page.doc.text(page.wrap(cell.name, label - 1).slice(0, 1), x, page.y + 4.2)
    })
    page.down(height); page.line(222)
  }
}
function signs(page: Page, [left, right]: [string, string], extra = 0): PaperSignLine {
  page.room(30 + extra); page.down(20 + extra)
  const half = (WIDTH - 14) / 2
  page.font(9.5); page.doc.setDrawColor(40)
  page.doc.line(LEFT, page.y, LEFT + half, page.y); page.doc.text(page.wrap(left, half).slice(0, 2), LEFT, page.y + 4.6)
  page.doc.line(RIGHT - half, page.y, RIGHT, page.y); page.doc.text(page.wrap(right, half).slice(0, 2), RIGHT - half, page.y + 4.6)
  return { y: page.y, left: LEFT, right: RIGHT, half, page: page.doc.getNumberOfPages() - 1 }
}

/** The saved sums: what is paid, how it came out, and the totals in bold. */
function drawCounted(page: Page, counted: NonNullable<SettlementText["counted"]>) {
  page.font(9); const note = page.wrap(counted.note, WIDTH)
  page.font(10); const rows = counted.lines.map((line) => ({ ...line, name: page.wrap(line.label, 78) })), height = (row: { name: string[] }) => row.name.length * 4.6 + 2
  page.room(10 + rows.reduce((sum, row) => sum + height(row), 0) + note.length * 4.2 + 34)
  page.font(11, true); page.doc.text("Hesablama", LEFT, page.y + 4); page.doc.text("Məbləğ", RIGHT, page.y + 4, { align: "right" }); page.down(6.4); page.line(60)
  for (const row of rows) {
    page.font(10, row.strong); page.doc.text(row.name, LEFT, page.y + 4.4); page.doc.text(row.sum, RIGHT, page.y + 4.4, { align: "right" })
    if (row.how) { page.font(9); page.doc.text(row.how, LEFT + 80, page.y + 4.4) }
    page.down(height(row)); page.line(row.strong ? 90 : 222)
  }
  page.font(9); page.doc.text(note, LEFT, page.y + 5); page.down(note.length * 4.2 + 2)
}

export function drawSettlement(text: SettlementText): Buffer {
  const page = sheet(text.company, text.title, text.subject)
  // Lines to fill in by hand have nothing to say once the sums are counted below.
  for (const section of text.sections.filter((one) => !text.counted || one.rows.some(([, value]) => value !== BLANK))) {
    page.room(18); page.font(11, true); page.doc.text(section.heading, LEFT, page.y + 4); page.down(6.4); page.line(150)
    if (section.wide) facts(page, section.rows); else pairs(page, section.rows)
    if (section.note) { page.font(9); const lines = page.wrap(section.note, WIDTH); page.room(lines.length * 4.2 + 2); page.doc.text(lines, LEFT, page.y + 4.4); page.down(lines.length * 4.2 + 1.6) }
    page.down(3.4)
  }
  if (text.counted) { drawCounted(page, text.counted); signs(page, text.signs); return bytesOf(page) }
  // The sums stay together with the lines to sign: half a table on the next page is a sheet nobody trusts.
  page.room(12 + text.sums.length * 8 + 30)
  page.font(11, true); page.doc.text("Hesablama (mühasib yazır)", LEFT, page.y + 4); page.doc.text("Məbləğ", RIGHT, page.y + 4, { align: "right" }); page.down(6.4); page.line(60)
  text.sums.forEach(([label, how], index) => {
    const last = index === text.sums.length - 1
    page.font(10.5, last); page.doc.text(label, LEFT, page.y + 5.6)
    if (how) { page.font(10); page.doc.text(how, LEFT + 84, page.y + 5.6) }
    page.down(8); page.line(last ? 60 : 190)
  })
  signs(page, text.signs)
  return bytesOf(page)
}

/** A numbered table whose head is repeated on every page it goes on to. */
function table(page: Page, columns: ReadonlyArray<{ name: string; w: number }>, rows: ReadonlyArray<readonly string[]>, least: number) {
  const at = columns.map((_, index) => LEFT + columns.slice(0, index).reduce((sum, one) => sum + one.w, 0))
  const head = () => { page.font(9.5, true); columns.forEach((one, index) => page.doc.text(one.name, at[index] + 1, page.y + 4)); page.down(6); page.line(60) }
  head()
  rows.forEach((row) => {
    page.font(10)
    const cells = row.map((value, index) => page.wrap(value, columns[index].w - 2)), height = Math.max(least, Math.max(...cells.map((lines) => lines.length)) * 4.6 + 4)
    if (page.y + height > BOTTOM) { page.room(height); head(); page.font(10) }
    cells.forEach((lines, index) => page.doc.text(lines, at[index] + 1, page.y + 5))
    page.down(height); page.line(200)
  })
}

export function drawHandover(text: HandoverText): Buffer {
  const page = sheet(text.company, text.title, "")
  facts(page, text.rows); page.down(8)
  table(page, [{ name: "№", w: 9 }, { name: "Nə təhvil verilir", w: 70 }, { name: "Kim qəbul etdi", w: 38 }, { name: "Tarix", w: 25 }, { name: "İmza", w: 24 }], text.items.map((item, index) => [String(index + 1), item.text, item.doneBy, item.doneOn, ""]), 11)
  signs(page, text.signs, 4)
  return bytesOf(page)
}

/** The act of issued things, and where both sign it. */
export function drawPropertyAct(text: PropertyActText): { bytes: Buffer; signLine: PaperSignLine } {
  const page = sheet(text.company, text.title, text.subject)
  facts(page, text.rows); page.down(8)
  table(page, [{ name: "№", w: 9 }, { name: "Nə verilib", w: 87 }, { name: "İnventar nömrəsi", w: 44 }, { name: "Verilib", w: 26 }], text.items.map((item, index) => [String(index + 1), item.name, item.number, item.issuedOn]), 9)
  page.font(10.5); const closing = page.wrap(text.closing, WIDTH); page.room(closing.length * 5 + 40)
  page.doc.text(closing, LEFT, page.y + 8); page.down(closing.length * 5 + 6)
  const signLine = signs(page, text.signs, 4)
  return { bytes: bytesOf(page), signLine }
}
