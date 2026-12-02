/**
 * The PDF of a letter to the other side of a contract (src/lib/clm/contract-letters.ts): our name on top,
 * who it is to, the number and date, the subject, the paragraphs, then our signature line — and, for a
 * termination by agreement, a line for the other side to sign that it agrees. Several pages for a long
 * claim, «page N / M» below. The words are `letterText`'s, so the PDF, the preview and the frozen text
 * say the same.
 */
import jsPDF from "jspdf"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"
import type { LetterLang, LetterText } from "@/lib/clm/contract-letters"

const PAGE_WORD: Record<LetterLang, string> = { az: "səhifə", ru: "стр.", en: "page" }

export function generateContractLetterPdf(input: { text: LetterText; ourName: string; lang: LetterLang }): Uint8Array {
  const { text, ourName, lang } = input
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
  room(lineHeight * (text.signer.length + 2) + 4)
  block([text.regards, ...text.signer], { gap: 10 })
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
