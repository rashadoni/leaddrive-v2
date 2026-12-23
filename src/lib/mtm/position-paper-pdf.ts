/**
 * The papers of «Vəzifələr» (src/lib/mtm/positions.ts, employment-changes.ts): a job description, a change's order with its
 * additional agreement and the job description after it — one PDF, signed on its own lines —, and «Ştat cədvəli».
 *
 * A text longer than a page goes on to the next; the two lines to sign never stand alone at the top of a page without a
 * word of the text before them. Where the lines are is measured while they are drawn, so a signature lands on its line.
 */
import { jsPDF } from "jspdf"
import { PDF_FONT, registerUnicodeFont } from "@/lib/pdf/unicode-font"
import { paintPersonnelPaper, type SignLine } from "@/lib/mtm/leave-order-pdf"
import { mmPlace } from "@/lib/mtm/employee-documents"
import type { PersonnelPaperText } from "@/lib/mtm/employee-templates"
import type { AgreementText } from "@/lib/mtm/employment-changes"
import { payText, staffingTotals, type InstructionPaper, type StaffingLine } from "@/lib/mtm/positions"
import type { SignPlace } from "@/lib/sign-docs/places"

const LEFT = 25, RIGHT = 185, WIDTH = RIGHT - LEFT, TOP = 26, BOTTOM = 276, LINE = 5.6
/** What the lines to sign take with the names under them. */
const SIGN_HEIGHT = 34

/** A line to sign and the page it is on (0-based). */
export type PaperSignLine = SignLine & { page: number }

const newDoc = () => { const doc = new jsPDF({ unit: "mm", format: "a4" }); registerUnicodeFont(doc); return doc }
const bytesOf = (doc: jsPDF) => Buffer.from(doc.output("arraybuffer"))
const pageOf = (doc: jsPDF) => doc.getNumberOfPages() - 1

/** Text that flows down the page and on to the next one. */
function flow(doc: jsPDF, start: number) {
  let y = start
  const room = (height: number) => { if (y + height > BOTTOM) { doc.addPage(); y = TOP } }
  return {
    get y() { return y },
    room,
    gap(height: number) { y += height },
    text(value: string, options: { bold?: boolean; size?: number; indent?: number; mark?: string; keep?: number } = {}) {
      const size = options.size ?? 11, indent = options.indent ?? 0
      doc.setFont(PDF_FONT, options.bold ? "bold" : "normal"); doc.setFontSize(size)
      const lines = doc.splitTextToSize(value, WIDTH - indent) as string[]
      // A heading stays with what follows it; a paragraph does not leave one line of itself behind.
      room(LINE * Math.min(lines.length, 2) + (options.keep ?? 0))
      lines.forEach((line, index) => {
        if (index) room(LINE)
        doc.setFont(PDF_FONT, options.bold ? "bold" : "normal"); doc.setFontSize(size)
        if (!index && options.mark) doc.text(options.mark, LEFT + indent - 5, y)
        doc.text(line, LEFT + indent, y)
        y += LINE
      })
    },
  }
}

function paintSignLines(doc: jsPDF, at: ReturnType<typeof flow>, left: string, right: string): PaperSignLine {
  at.room(SIGN_HEIGHT)
  const y = at.y + 20, half = (WIDTH - 12) / 2
  doc.setDrawColor(40); doc.setFont(PDF_FONT, "normal"); doc.setFontSize(10)
  doc.line(LEFT, y, LEFT + half, y)
  doc.text((doc.splitTextToSize(left, half) as string[]).slice(0, 2), LEFT, y + 5)
  doc.line(RIGHT - half, y, RIGHT, y)
  doc.text((doc.splitTextToSize(right, half) as string[]).slice(0, 2), RIGHT - half, y + 5)
  return { y, left: LEFT, right: RIGHT, half, page: pageOf(doc) }
}

function heading(doc: jsPDF, company: string, title: string, lines: string[]): ReturnType<typeof flow> {
  const center = (LEFT + RIGHT) / 2
  let y = TOP
  if (company) {
    doc.setFont(PDF_FONT, "normal"); doc.setFontSize(11)
    const name = doc.splitTextToSize(company, WIDTH) as string[]
    doc.text(name, center, y, { align: "center" }); y += name.length * LINE + 4
  }
  doc.setFont(PDF_FONT, "bold"); doc.setFontSize(15)
  const big = doc.splitTextToSize(title, WIDTH) as string[]
  doc.text(big, center, y, { align: "center" }); y += big.length * 7
  doc.setFont(PDF_FONT, "normal"); doc.setFontSize(11)
  for (const line of lines.filter(Boolean)) { const wrapped = doc.splitTextToSize(line, WIDTH) as string[]; doc.text(wrapped, center, y, { align: "center" }); y += wrapped.length * LINE }
  return flow(doc, y + 6)
}

function paintInstruction(doc: jsPDF, paper: InstructionPaper): PaperSignLine {
  const at = heading(doc, paper.company, paper.title, [paper.subject, paper.version])
  at.text(paper.intro); at.gap(3)
  paper.sections.forEach((section, number) => {
    at.text(`${number + 1}. ${section.heading}`, { bold: true, size: 12, keep: LINE * 2 }); at.gap(1)
    section.points.forEach((point, index) => { at.text(`${number + 1}.${index + 1}. ${point}`, { indent: 4 }); at.gap(1) })
    at.gap(3)
  })
  return paintSignLines(doc, at, paper.approved, paper.acquainted)
}

function paintAgreement(doc: jsPDF, text: AgreementText): PaperSignLine {
  const at = heading(doc, "", text.title, [text.date])
  for (const paragraph of text.paragraphs) { at.text(paragraph); at.gap(3) }
  return paintSignLines(doc, at, text.company, text.employee)
}

/** A job description as a PDF, and where it is signed. */
export function drawInstructionPaper(paper: InstructionPaper): { bytes: Buffer; signLine: PaperSignLine; pages: number } {
  const doc = newDoc(), signLine = paintInstruction(doc, paper)
  return { bytes: bytesOf(doc), signLine, pages: doc.getNumberOfPages() }
}

/** A change's paper: the order, the agreement, and the new position's job description when it is a text. */
export function drawChangePaper(input: { order: PersonnelPaperText; agreement: AgreementText; instruction: InstructionPaper | null }): { bytes: Buffer; signLines: PaperSignLine[]; pages: number } {
  const doc = newDoc()
  const signLines: PaperSignLine[] = [{ ...paintPersonnelPaper(doc, input.order), page: 0 }]
  doc.addPage(); signLines.push(paintAgreement(doc, input.agreement))
  if (input.instruction) { doc.addPage(); signLines.push(paintInstruction(doc, input.instruction)) }
  return { bytes: bytesOf(doc), signLines, pages: doc.getNumberOfPages() }
}

/** On every page with lines the company signs on the left and the employee on the right. */
export function paperPlaces(signLines: readonly PaperSignLine[], who: { company: number | null; employee: number }): SignPlace[] {
  return signLines.flatMap((line, index) => {
    const box = { y: line.y - 17, w: line.half, h: 15 }
    const employee = mmPlace(`hr-paper-employee-${index + 1}`, who.employee, line.page, { x: line.right - line.half, ...box })
    return who.company === null ? [employee] : [mmPlace(`hr-paper-company-${index + 1}`, who.company, line.page, { x: line.left, ...box }), employee]
  })
}

/** «Ştat cədvəli»: units with their positions, how many places, how many are taken, the salary and the month's fund. */
export function drawStaffingTable(input: { company: string; day: string; director: string; lines: readonly StaffingLine[]; withPay: boolean }): Buffer {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" })
  registerUnicodeFont(doc)
  const left = 15, right = 282, bottom = 190, dotted = `${input.day.slice(8)}.${input.day.slice(5, 7)}.${input.day.slice(0, 4)}`
  const columns: Array<{ name: string; x: number; w: number; number?: boolean }> = input.withPay
    ? [{ name: "№", x: left, w: 10 }, { name: "Vəzifə", x: left + 10, w: 92 }, { name: "Ştat", x: left + 102, w: 20, number: true }, { name: "Tutulub", x: left + 122, w: 24, number: true }, { name: "Boş", x: left + 146, w: 20, number: true },
      { name: "Aylıq əmək haqqı", x: left + 166, w: 48, number: true }, { name: "Aylıq fond", x: left + 214, w: 53, number: true }]
    : [{ name: "№", x: left, w: 10 }, { name: "Vəzifə", x: left + 10, w: 167 }, { name: "Ştat", x: left + 177, w: 30, number: true }, { name: "Tutulub", x: left + 207, w: 30, number: true }, { name: "Boş", x: left + 237, w: 30, number: true }]
  let y = 20
  const cell = (index: number, value: string, bold = false) => {
    const column = columns[index]
    doc.setFont(PDF_FONT, bold ? "bold" : "normal")
    if (column.number) doc.text(value, column.x + column.w - 2, y, { align: "right" })
    else doc.text((doc.splitTextToSize(value, column.w - 2) as string[])[0] ?? "", column.x + 1, y)
  }
  const head = () => { doc.setFontSize(9.5); columns.forEach((column, index) => cell(index, column.name, true)); y += 2.5; doc.setDrawColor(60); doc.line(left, y, right, y); y += 5.5 }
  const row = (height: number) => { if (y + height > bottom) { doc.addPage(); y = 20; head() } }
  doc.setFont(PDF_FONT, "normal"); doc.setFontSize(11)
  doc.text((doc.splitTextToSize(input.company, 150) as string[]).slice(0, 2), left, y)
  doc.text("Təsdiq edirəm", right, y, { align: "right" })
  doc.text((doc.splitTextToSize(input.director, 100) as string[])[0] ?? "", right, y + 6, { align: "right" })
  doc.setDrawColor(60); doc.line(right - 60, y + 18, right, y + 18)
  y += 26
  doc.setFont(PDF_FONT, "bold"); doc.setFontSize(15); doc.text("ŞTAT CƏDVƏLİ", (left + right) / 2, y, { align: "center" }); y += 6
  doc.setFont(PDF_FONT, "normal"); doc.setFontSize(10.5); doc.text(dotted, (left + right) / 2, y, { align: "center" }); y += 10
  head()
  let unit: string | null = null, number = 0
  for (const line of input.lines) {
    if (line.unit !== unit) {
      unit = line.unit; row(14)
      doc.setFont(PDF_FONT, "bold"); doc.setFontSize(10); doc.text((doc.splitTextToSize(unit || "Struktur bölməsi yazılmayıb", right - left) as string[])[0], left + 1, y); y += 6
    }
    row(7); number += 1; doc.setFontSize(9.5)
    const values = [String(number), line.name, String(line.headcount), String(line.occupied), String(Math.max(0, line.headcount - line.occupied)),
      ...(input.withPay ? [line.pay ? `${payText(line.pay.cents)} ${line.pay.currency}` : "—", line.pay ? `${payText(line.pay.cents * line.headcount)} ${line.pay.currency}` : "—"] : [])]
    values.forEach((value, index) => cell(index, value))
    y += 2.2; doc.setDrawColor(215); doc.line(left, y, right, y); y += 4.6
  }
  const totals = staffingTotals(input.lines)
  row(8 + totals.fund.length * 6); doc.setFontSize(10)
  cell(1, "Cəmi", true); cell(2, String(totals.headcount), true); cell(3, String(totals.occupied), true); cell(4, String(totals.vacant), true)
  if (input.withPay) for (const sum of totals.fund) { cell(6, `${payText(sum.cents)} ${sum.currency}`, true); y += 6 }
  return bytesOf(doc)
}
