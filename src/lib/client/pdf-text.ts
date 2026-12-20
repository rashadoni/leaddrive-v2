/**
 * The paragraphs of a PDF the person chose, read in the browser with the same pdf.js that draws PDFs on
 * «İmzalar» (src/lib/client/pdf-view.ts) — owner 2026-12-20, a contract template from a PDF. Only the paragraphs go
 * to the server (src/app/api/v1/contract-templates/import-docx); the file itself does not.
 *
 * A scanned PDF is pictures: it has no text, and `PdfTextError("NO_TEXT")` says so — reading a picture would need
 * OCR, which the template page does not do.
 */
import { pdfJs, type PdfDocument } from "@/lib/client/pdf-view"
import { PDF_MAX_PAGES, paragraphsOfLines, pdfPageLines, type PdfTextItem, type PlainLine } from "@/lib/clm/plain-document"

export class PdfTextError extends Error {
  constructor(readonly code: "NO_TEXT" | "TOO_MANY_PAGES" | "UNREADABLE") {
    super(code)
  }
}

interface TextPage {
  getTextContent(): Promise<{ items: Array<PdfTextItem | { type: string }> }>
}

export async function readPdfParagraphs(file: File): Promise<string[]> {
  let pdf: PdfDocument
  try {
    const lib = await pdfJs()
    const data = new Uint8Array(await file.arrayBuffer())
    pdf = await lib.getDocument({ data, isEvalSupported: false, standardFontDataUrl: "/vendor/pdfjs/standard_fonts/" }).promise
  } catch {
    throw new PdfTextError("UNREADABLE")
  }
  try {
    if (pdf.numPages > PDF_MAX_PAGES) throw new PdfTextError("TOO_MANY_PAGES")
    const pages: PlainLine[][] = []
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = (await pdf.getPage(n)) as unknown as TextPage
      const content = await page.getTextContent()
      pages.push(pdfPageLines(content.items.filter((item): item is PdfTextItem => "str" in item)))
    }
    const paragraphs = paragraphsOfLines(pages)
    if (paragraphs.join("").replace(/\s/gu, "").length < 20) throw new PdfTextError("NO_TEXT")
    return paragraphs
  } catch (e) {
    throw e instanceof PdfTextError ? e : new PdfTextError("UNREADABLE")
  } finally {
    void pdf.destroy().catch(() => undefined)
  }
}
