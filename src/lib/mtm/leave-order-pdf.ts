import { jsPDF } from "jspdf"
import { PDF_FONT, registerUnicodeFont } from "@/lib/pdf/unicode-font"
import { leaveOrderText, type LeaveOrderPaper } from "@/lib/mtm/leave-order-text"

export function buildLeaveOrderPdf(paper: LeaveOrderPaper): Buffer {
  return drawLeaveOrder(paper).bytes
}

/**
 * The same paper, and where its two signature lines are (millimetres on the A4 page): a leave order sent for
 * signature from the employee's card is signed on its own lines — the director's on the left, the employee's
 * on the right (src/lib/mtm/employee-documents.ts, `leaveOrderPlaces`).
 */
export function buildLeaveOrderPdfForSigning(paper: LeaveOrderPaper): { bytes: Buffer; signLine: { y: number; left: number; right: number; half: number } } {
  return drawLeaveOrder(paper)
}

function drawLeaveOrder(paper: LeaveOrderPaper): { bytes: Buffer; signLine: { y: number; left: number; right: number; half: number } } {
  const doc = new jsPDF({ unit: "mm", format: "a4" }), text = leaveOrderText(paper)
  registerUnicodeFont(doc)
  const left = 25, right = doc.internal.pageSize.getWidth() - 25, center = (left + right) / 2, width = right - left
  doc.setFontSize(12); doc.setFont(PDF_FONT, "normal")
  const company = doc.splitTextToSize(text.company, width) as string[]
  doc.text(company, center, 30, { align: "center" })
  let y = 30 + company.length * 6 + 4
  doc.setFont(PDF_FONT, "bold"); doc.setFontSize(16); doc.text(text.title, center, y, { align: "center" }); y += 7
  doc.setFont(PDF_FONT, "normal"); doc.setFontSize(11); doc.text(text.date, center, y, { align: "center" }); y += 14
  doc.setFont(PDF_FONT, "bold"); doc.setFontSize(12); doc.text(text.subject, left, y); y += 8
  doc.setFont(PDF_FONT, "normal"); doc.setFontSize(11)
  const basis = doc.splitTextToSize(text.basis, width) as string[]
  doc.text(basis, left, y); y += basis.length * 5.6 + 4
  doc.setDrawColor(190); doc.line(left, y, right, y)
  for (const [label, value] of text.rows) {
    doc.setFont(PDF_FONT, "bold")
    const lines = doc.splitTextToSize(value, width - 60) as string[]
    doc.text(lines, left + 60, y + 6.5)
    doc.setFont(PDF_FONT, "normal"); doc.text(label, left, y + 6.5)
    y += lines.length * 5.4 + 4.6
    doc.line(left, y, right, y)
  }
  y += 11; doc.text(text.payment, left, y); y += 26
  doc.setDrawColor(40); doc.setFontSize(10)
  const half = (width - 12) / 2
  doc.line(left, y, left + half, y); doc.line(right - half, y, right, y)
  doc.text(doc.splitTextToSize(text.director, half) as string[], left, y + 5)
  doc.text(doc.splitTextToSize(text.acquainted, half) as string[], right - half, y + 5)
  return { bytes: Buffer.from(doc.output("arraybuffer")), signLine: { y, left, right, half } }
}
