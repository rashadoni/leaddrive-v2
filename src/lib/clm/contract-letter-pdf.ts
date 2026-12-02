/**
 * The PDF of a letter to the other side of a contract (src/lib/clm/contract-letters.ts): our name on top,
 * who it is to, the number and date, the subject, the paragraphs, then our signature line — and, for a
 * termination by agreement, a line for the other side to sign that it agrees. Several pages for a long
 * claim, «page N / M» below. The words are `letterText`'s, so the PDF, the preview and the frozen text
 * say the same.
 *
 * Our signature line (owner 2026-12-02, mock «Печать и подпись на письмах клиенту», «Давай»): a letter that goes
 * by e-mail carries the signer's signature and the company stamp from «Настройки → Счета»
 * (src/lib/company-marks.ts) over the line; a letter for paper carries none and leaves the place for the stamp
 * (M.Y.) — a printed picture of a stamp is not a stamp, so it is signed and stamped by hand.
 */
import jsPDF from "jspdf"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"
import type { LetterLang, LetterText } from "@/lib/clm/contract-letters"
import type { MarkImage } from "@/lib/company-marks"

const PAGE_WORD: Record<LetterLang, string> = { az: "səhifə", ru: "стр.", en: "page" }
/** «Место печати» as each language writes it under a signature. */
const STAMP_PLACE: Record<LetterLang, string> = { az: "M.Y.", ru: "М.П.", en: "L.S." }

export interface LetterMarks {
  signature: MarkImage | null
  stamp: MarkImage | null
}

export function generateContractLetterPdf(input: {
  text: LetterText
  ourName: string
  lang: LetterLang
  /** E-mail: the pictures to put on (none uploaded — none drawn). Paper: null — the place for the stamp. */
  marks: LetterMarks | null
}): Uint8Array {
  const { text, ourName, lang, marks } = input
  const doc = new jsPDF({ unit: "mm", format: "a4" })
  const FONT = registerUnicodeFont(doc)
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 22
  const width = pageWidth - margin * 2
  const bottom = pageHeight - 22
  const lineHeight = 5.2
  let y = 22

  const room = (needed: number) => {
    if (y + needed > bottom) {
      doc.addPage()
      y = 22
    }
  }
  const block = (lines: string[], opts: { bold?: boolean; size?: number; align?: "left" | "right" | "center"; gap?: number } = {}) => {
    doc.setFont(FONT, opts.bold ? "bold" : "normal")
    doc.setFontSize(opts.size ?? 10.5)
    const x = opts.align === "right" ? pageWidth - margin : opts.align === "center" ? pageWidth / 2 : margin
    for (const raw of lines) {
      for (const l of doc.splitTextToSize(raw, opts.align ? width * 0.6 : width) as string[]) {
        room(lineHeight)
        doc.text(l, x, y, opts.align && opts.align !== "left" ? { align: opts.align } : undefined)
        y += lineHeight
      }
    }
    y += opts.gap ?? 0
  }

  /** Role — the line — name; on the line the signature, across its start the stamp, or for paper its place. */
  function signatureRow() {
    // the stamp reaches 18 mm above the line: it starts below the company's name, not over it
    const lineY = y + 20
    const lineStart = margin + 40
    const lineEnd = lineStart + 52
    const stampCenter = { x: lineStart + 8, y: lineY - 3 }
    doc.setFont(FONT, "normal")
    doc.setFontSize(10.5)
    const role = doc.splitTextToSize(text.sign.role, 28) as string[]
    role.forEach((line, i) => doc.text(line, margin, lineY - (role.length - 1 - i) * lineHeight))
    if (text.sign.name) doc.text(text.sign.name, lineEnd + 4, lineY)
    doc.setDrawColor(40, 40, 40)
    doc.setLineWidth(0.25)
    doc.line(lineStart, lineY + 1, lineEnd, lineY + 1)
    if (!marks) {
      doc.setDrawColor(150, 150, 150)
      doc.setLineDashPattern([1, 1], 0)
      doc.circle(stampCenter.x, stampCenter.y, 15, "S")
      doc.setLineDashPattern([], 0)
      doc.setFontSize(8.5)
      doc.setTextColor(140, 140, 140)
      doc.text(STAMP_PLACE[lang], stampCenter.x, stampCenter.y + 1, { align: "center" })
      doc.setTextColor(25, 25, 25)
    } else {
      // the stamp first, the signature over it — as a hand signs over a stamp
      if (marks.stamp) picture(marks.stamp, "stamp", { centerX: stampCenter.x, centerY: stampCenter.y, maxW: 36, maxH: 36 })
      if (marks.signature) picture(marks.signature, "signature", { left: lineStart + 4, bottom: lineY + 3, maxW: 46, maxH: 17 })
    }
    doc.setLineWidth(0.2)
    y = lineY + 22
  }
  /**
   * `alias` names the picture: jsPDF otherwise knows a picture by the first half of its bytes, and two of one size
   * could merge. "FAST" deflates it: by default jsPDF stores the pixels raw, and a stamp made a letter 2.4 MB.
   */
  function picture(image: MarkImage, alias: string, at: { maxW: number; maxH: number } & ({ centerX: number; centerY: number } | { left: number; bottom: number })) {
    const props = doc.getImageProperties(image.bytes)
    const scale = Math.min(at.maxW / props.width, at.maxH / props.height)
    const w = props.width * scale
    const h = props.height * scale
    const x = "centerX" in at ? at.centerX - w / 2 : at.left
    const top = "centerY" in at ? at.centerY - h / 2 : at.bottom - h
    doc.addImage(image.bytes, image.type === "png" ? "PNG" : "JPEG", x, top, w, h, alias, "FAST")
  }

  doc.setTextColor(25, 25, 25)
  // our name, as on a letterhead
  block([ourName], { bold: true, size: 12, gap: 2 })
  doc.setDrawColor(180, 180, 180)
  doc.line(margin, y, pageWidth - margin, y)
  y += 8

  block(text.to, { align: "right", gap: 6 })
  block([text.numberLine], { size: 9.5, gap: 8 })
  block([text.subject], { bold: true, size: 12, align: "center", gap: 6 })
  for (const p of text.paragraphs) {
    // a claim's own text keeps its line breaks
    block(p.split("\n"), { gap: 3 })
  }
  y += 6
  // regards, our name and the signature row stay on one page: the stamp reaches 15 mm below the line
  room(lineHeight * 2 + 48)
  block([text.regards, ...text.signer.slice(0, -1)], { gap: 2 })
  signatureRow()
  if (text.agreed) {
    room(lineHeight * text.agreed.length + 4)
    block(text.agreed)
  }

  const pages = doc.getNumberOfPages()
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page)
    doc.setFont(FONT, "normal")
    doc.setFontSize(8)
    doc.setTextColor(150, 150, 150)
    doc.text(`${text.numberLine} · ${PAGE_WORD[lang]} ${page} / ${pages}`, pageWidth / 2, pageHeight - 8, { align: "center" })
  }
  return new Uint8Array(doc.output("arraybuffer"))
}
