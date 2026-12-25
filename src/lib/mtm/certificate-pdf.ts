/**
 * An «Arayış» as a PDF (src/lib/mtm/certificates.ts): one page, the company above, the words, the director's line. With
 * the company's own signature and stamp (src/lib/company-marks.ts) it is a file the person takes themselves; printed, it
 * leaves the line empty and shows where the stamp goes.
 */
import { jsPDF } from "jspdf"
import { PDF_FONT, registerUnicodeFont } from "@/lib/pdf/unicode-font"
import type { MarkImage } from "@/lib/company-marks"
import type { CertificateText } from "@/lib/mtm/certificates"

const LEFT = 25, RIGHT = 185, WIDTH = RIGHT - LEFT, CENTER = (LEFT + RIGHT) / 2, LINE = 6.4
export interface CertificateMarks { signature: MarkImage | null; stamp: MarkImage | null }

export function drawCertificate(text: CertificateText, marks: CertificateMarks | null): Buffer {
  const doc = new jsPDF({ unit: "mm", format: "a4" })
  registerUnicodeFont(doc)
  let y = 34
  doc.setFont(PDF_FONT, "bold"); doc.setFontSize(12.5)
  const company = doc.splitTextToSize(text.company, WIDTH) as string[]
  doc.text(company, CENTER, y, { align: "center" }); y += company.length * 6 + 2
  doc.setDrawColor(180); doc.line(LEFT, y, RIGHT, y); y += 20
  doc.setFontSize(16); doc.text(text.title, CENTER, y, { align: "center" }); y += 7
  doc.setFont(PDF_FONT, "normal"); doc.setFontSize(11.5); doc.text(text.date, CENTER, y, { align: "center" }); y += 18
  doc.setFontSize(12)
  for (const paragraph of text.paragraphs) {
    const lines = doc.splitTextToSize(paragraph, WIDTH) as string[]
    doc.text(lines, LEFT, y, { lineHeightFactor: 1.5 }); y += lines.length * LINE + 5
  }
  y += 30
  const start = LEFT + 78, end = RIGHT, stamp = { x: start + 12, y: y - 3 }
  doc.setFontSize(11)
  const signer = doc.splitTextToSize(text.signer, 72) as string[]
  signer.forEach((line, index) => doc.text(line, LEFT, y - (signer.length - 1 - index) * 5.4))
  doc.setDrawColor(40); doc.setLineWidth(0.25); doc.line(start, y + 1, end, y + 1)
  const picture = (image: MarkImage, alias: string, box: { maxW: number; maxH: number; x: number; y: number }) => {
    const props = doc.getImageProperties(image.bytes), scale = Math.min(box.maxW / props.width, box.maxH / props.height), w = props.width * scale, h = props.height * scale
    // The name keeps two pictures of one size apart; «FAST» keeps the file small.
    doc.addImage(image.bytes, image.type === "png" ? "PNG" : "JPEG", box.x - w / 2, box.y - h / 2, w, h, alias, "FAST")
  }
  if (marks?.stamp) picture(marks.stamp, "stamp", { maxW: 36, maxH: 36, x: stamp.x, y: stamp.y })
  else if (!marks) {
    doc.setDrawColor(150); doc.setLineDashPattern([1, 1], 0); doc.circle(stamp.x, stamp.y, 15, "S"); doc.setLineDashPattern([], 0)
    doc.setFontSize(8.5); doc.setTextColor(140); doc.text("M.Y.", stamp.x, stamp.y + 1, { align: "center" }); doc.setTextColor(20)
  }
  if (marks?.signature) picture(marks.signature, "signature", { maxW: 46, maxH: 17, x: start + 42, y: y - 6 })
  return Buffer.from(doc.output("arraybuffer"))
}
