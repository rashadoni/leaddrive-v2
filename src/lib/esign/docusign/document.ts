/**
 * What DocuSign is given to sign: the contract's PDF with a page for the signatures after its last one, and
 * the exact place of every signature on that page. A place by coordinates, not by searching the text for an
 * «anchor»: a contract that happens to contain the anchor's words would get a second signature field.
 */
import { jsPDF } from "jspdf"
import { PDFDocument } from "pdf-lib"
import { PDF_FONT, registerUnicodeFont } from "@/lib/pdf/unicode-font"
import type { Locale } from "@/i18n/routing"

const WORDS: Record<Locale, { heading: string; sign: string; date: string }> = {
  az: { heading: "İmza səhifəsi", sign: "imza", date: "tarix" },
  ru: { heading: "Страница подписей", sign: "подпись", date: "дата" },
  en: { heading: "Signature page", sign: "signature", date: "date" },
}

/** Millimetres on an A4 page. */
const LEFT = 25
const RIGHT = 185
const TOP = 58
const ROW = 44
const PER_PAGE = 5
const SIGN_X = 92
const DATE_X = 150
/** DocuSign counts from the top left corner, 72 to the inch. */
const points = (mm: number) => Math.round((mm * 72) / 25.4)

export interface SignaturePlace {
  /** 1-based page of the whole file. */
  page: number
  sign: { x: number; y: number }
  date: { x: number; y: number }
}

export async function withSignaturePages(
  contractPdf: Uint8Array,
  input: { title: string; company: string; locale: Locale; signers: string[] },
): Promise<{ bytes: Buffer; places: SignaturePlace[] }> {
  const words = WORDS[input.locale] ?? WORDS.az
  const doc = new jsPDF({ unit: "mm", format: "a4" })
  registerUnicodeFont(doc)
  const places: Array<Omit<SignaturePlace, "page"> & { page: number }> = []
  input.signers.forEach((fullName, index) => {
    const slot = index % PER_PAGE
    const page = Math.floor(index / PER_PAGE)
    if (slot === 0) {
      if (page > 0) doc.addPage()
      const centre = (LEFT + RIGHT) / 2
      doc.setFont(PDF_FONT, "normal").setFontSize(11).setTextColor(90)
      doc.text((doc.splitTextToSize(input.company, RIGHT - LEFT) as string[]).slice(0, 2), centre, 22, { align: "center" })
      doc.setFont(PDF_FONT, "bold").setFontSize(15).setTextColor(20)
      doc.text(words.heading, centre, 34, { align: "center" })
      doc.setFont(PDF_FONT, "normal").setFontSize(11)
      doc.text((doc.splitTextToSize(input.title, RIGHT - LEFT) as string[]).slice(0, 2), centre, 42, { align: "center" })
    }
    const line = TOP + slot * ROW + 26
    doc.setFont(PDF_FONT, "bold").setFontSize(11).setTextColor(20)
    doc.text((doc.splitTextToSize(`${index + 1}. ${fullName}`, SIGN_X - LEFT - 6) as string[]).slice(0, 3), LEFT, line - 8)
    doc.setDrawColor(60)
    doc.line(SIGN_X, line, DATE_X - 6, line)
    doc.line(DATE_X, line, RIGHT, line)
    doc.setFont(PDF_FONT, "normal").setFontSize(8.5).setTextColor(120)
    doc.text(words.sign, SIGN_X, line + 4)
    doc.text(words.date, DATE_X, line + 4)
    places.push({ page, sign: { x: points(SIGN_X + 2), y: points(line - 15) }, date: { x: points(DATE_X + 1), y: points(line - 6) } })
  })
  const file = await PDFDocument.load(contractPdf)
  const before = file.getPageCount()
  const added = await PDFDocument.load(new Uint8Array(doc.output("arraybuffer")))
  for (const page of await file.copyPages(added, added.getPageIndices())) file.addPage(page)
  return { bytes: Buffer.from(await file.save()), places: places.map((place) => ({ ...place, page: before + place.page + 1 })) }
}
