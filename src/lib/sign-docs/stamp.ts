/**
 * The PDF with the signatures in it: the uploaded file, each signature, date
 * and text in the place the sender put it, and — in the finished file — the
 * signature sheet after the last page.
 *
 * The original is read and never written: what comes out is another file. Who
 * signed, when, from where and how it was confirmed is on the sheet, the same
 * one a contract's signed PDF carries (src/lib/clm/signature-sheet.ts).
 */
import fontkit from "@pdf-lib/fontkit"
import {
  PDFDocument,
  concatTransformationMatrix,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib"
import { jsPDF } from "jspdf"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"
import { DEJAVU_SANS_REGULAR_B64 } from "@/lib/pdf/fonts/dejavu-sans"
import { DANCING_SCRIPT_B64 } from "@/lib/pdf/fonts/dancing-script"
import { CAVEAT_B64 } from "@/lib/pdf/fonts/caveat"
import { drawSignatureSheet, signatureMark, signatureSheetContent, type SheetLang, type SignatureSheet, type SignatureSheetSigner } from "@/lib/clm/signature-sheet"
import { shownPageSize } from "@/lib/sign-docs/pdf-file"
import type { SignPlace } from "@/lib/sign-docs/places"

export interface StampSigner extends SignatureSheetSigner {
  placeValues?: unknown
}

const INK = rgb(0.11, 0.2, 0.52)
const BLACK = rgb(0.1, 0.1, 0.1)
const GREY = rgb(0.42, 0.45, 0.5)
const LINE = rgb(0.6, 0.64, 0.7)

/** `14.12.2026` and `14.12.2026, 10:20` on the organization's clock. */
export function stampDate(at: Date, timeZone: string, withTime = false): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at)
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ""
  const day = `${get("day")}.${get("month")}.${get("year")}`
  return withTime ? `${day}, ${get("hour")}:${get("minute")}` : day
}

/** The handwriting a typed name is drawn in: Dancing Script has no Cyrillic, Caveat has both. */
export function signatureFont(name: string): "dancing-script" | "caveat" {
  return /[Ѐ-ӿ]/.test(name) ? "caveat" : "dancing-script"
}

/** Draws in the page as it is shown: x from the left, y from the bottom, whatever the page's crop and turn. */
function inShownPage(page: PDFPage, draw: () => void): void {
  const box = page.getCropBox()
  const angle = ((page.getRotation().angle % 360) + 360) % 360
  const matrix: [number, number, number, number, number, number] =
    angle === 90 ? [0, 1, -1, 0, box.x + box.width, box.y]
      : angle === 180 ? [-1, 0, 0, -1, box.x + box.width, box.y + box.height]
        : angle === 270 ? [0, -1, 1, 0, box.x, box.y + box.height]
          : [1, 0, 0, 1, box.x, box.y]
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matrix))
  draw()
  page.pushOperators(popGraphicsState())
}

/** A character the font does not have would print as an empty box: it is left out. */
function printable(font: PDFFont, text: string): string {
  const known = new Set(font.getCharacterSet())
  return [...text].filter((ch) => known.has(ch.codePointAt(0)!)).join("")
}

/** The largest size at which the text fits the width, no larger than `max`. */
function fitted(font: PDFFont, text: string, width: number, max: number): number {
  const at1 = font.widthOfTextAtSize(text, 1)
  return at1 > 0 ? Math.min(max, width / at1) : max
}

export interface StampInput {
  original: Uint8Array
  places: readonly SignPlace[]
  signers: readonly StampSigner[]
  timeZone: string
  /** The finished file carries the signature sheet; the page a signer reads does not. */
  sheet?: { lang: SheetLang; title: string; contentHash: string; sentAt: Date | null; completedAt: Date | null } | null
}

export async function stampPdf(input: StampInput): Promise<Buffer> {
  const pdf = await PDFDocument.load(input.original, { updateMetadata: false })
  pdf.registerFontkit(fontkit)
  // Signers in their order: a place names the signer by number, and people who only get a copy have none.
  const signers = input.signers.filter((s) => s.role === "signer").sort((a, b) => a.order - b.order)
  const signed = (place: SignPlace) => {
    const signer = signers[place.signer - 1]
    return signer && signer.status === "signed" && signer.signedAt ? signer : null
  }
  const filled = input.places.filter(signed)

  if (filled.length > 0) {
    const plain = await pdf.embedFont(Buffer.from(DEJAVU_SANS_REGULAR_B64, "base64"), { subset: true })
    const hands = new Map<string, PDFFont>()
    const hand = async (name: string) => {
      const key = signatureFont(name)
      let font = hands.get(key)
      if (!font) {
        font = await pdf.embedFont(Buffer.from(key === "caveat" ? CAVEAT_B64 : DANCING_SCRIPT_B64, "base64"), { subset: true })
        hands.set(key, font)
      }
      return font
    }
    const pages = pdf.getPages()
    for (const place of filled) {
      const signer = signed(place)!
      const page = pages[place.page - 1]
      if (!page) continue
      const size = shownPageSize(page)
      const x = place.x * size.width
      const w = place.w * size.width
      const h = place.h * size.height
      const bottom = size.height - place.y * size.height - h
      const mark = place.kind === "signature" ? signatureMark(signer) : null
      const font = mark?.kind === "typed" ? await hand(mark.text) : null

      inShownPage(page, () => {
        if (place.kind === "date" || place.kind === "text") {
          const values = signer.placeValues && typeof signer.placeValues === "object" ? (signer.placeValues as Record<string, unknown>) : {}
          const value = place.kind === "date" ? stampDate(signer.signedAt!, input.timeZone) : typeof values[place.id] === "string" ? (values[place.id] as string) : ""
          const written = printable(plain, value)
          if (!written) return
          const fs = fitted(plain, written, w - 2, Math.min(11, h * 0.72))
          page.drawText(written, { x: x + 1, y: bottom + (h - fs * 0.72) / 2, size: fs, font: plain, color: BLACK })
          return
        }
        // The signature, a line under it, and when it was made.
        const caption = Math.min(7.5, Math.max(4, h * 0.15))
        const lineY = bottom + caption * 1.6
        const room = bottom + h - lineY
        if (mark?.kind === "typed" && font) {
          const written = printable(font, mark.text)
          const fs = fitted(font, written, w * 0.94, room * 0.78)
          page.drawText(written, { x: x + w * 0.02, y: lineY + room * 0.24, size: fs, font, color: INK })
        } else if (mark?.kind === "drawn") {
          // To the ink itself, not to the canvas: a small scrawl in a corner would come out as a dot.
          const points = mark.strokes.flat()
          const minX = Math.min(...points.map((p) => p[0]))
          const maxX = Math.max(...points.map((p) => p[0]))
          const minY = Math.min(...points.map((p) => p[1]))
          const maxY = Math.max(...points.map((p) => p[1]))
          const scale = Math.min((w * 0.94) / Math.max(1, maxX - minX), (room * 0.88) / Math.max(1, maxY - minY))
          const px = (v: number) => x + w * 0.02 + (v - minX) * scale
          const py = (v: number) => lineY + room * 0.08 + (maxY - v) * scale
          const thickness = Math.min(1.6, Math.max(0.7, h * 0.025))
          for (const stroke of mark.strokes) {
            if (stroke.length === 1) {
              page.drawCircle({ x: px(stroke[0][0]), y: py(stroke[0][1]), size: thickness / 2, color: INK })
            }
            for (let i = 1; i < stroke.length; i++) {
              page.drawLine({ start: { x: px(stroke[i - 1][0]), y: py(stroke[i - 1][1]) }, end: { x: px(stroke[i][0]), y: py(stroke[i][1]) }, thickness, color: INK })
            }
          }
        }
        page.drawLine({ start: { x, y: lineY }, end: { x: x + w, y: lineY }, thickness: 0.5, color: LINE })
        page.drawText(stampDate(signer.signedAt!, input.timeZone, true), { x, y: bottom + caption * 0.3, size: caption, font: plain, color: GREY })
      })
    }
  }

  if (input.sheet) {
    const doc = new jsPDF({ unit: "mm", format: "a4" })
    const font = registerUnicodeFont(doc)
    const sheet: SignatureSheet = { sentAt: input.sheet.sentAt, completedAt: input.sheet.completedAt, versionNo: null, contentHash: input.sheet.contentHash, signers: [...input.signers] }
    drawSignatureSheet(doc, font, signatureSheetContent(sheet, { contractNumber: "", title: input.sheet.title, file: true }, input.sheet.lang, input.timeZone), (name) => {
      // the name in the sheet is written in the hand it was signed with
      const hand = signatureFont(name)
      if (!doc.getFontList()[hand]) {
        doc.addFileToVFS(`${hand}.ttf`, hand === "caveat" ? CAVEAT_B64 : DANCING_SCRIPT_B64)
        doc.addFont(`${hand}.ttf`, hand, "normal")
      }
      return hand
    })
    doc.deletePage(1) // the sheet starts on a page of its own, after the document's
    const sheetPdf = await PDFDocument.load(doc.output("arraybuffer"), { updateMetadata: false })
    for (const page of await pdf.copyPages(sheetPdf, sheetPdf.getPageIndices())) pdf.addPage(page)
  }
  return Buffer.from(await pdf.save())
}
