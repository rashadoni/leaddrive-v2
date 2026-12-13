/**
 * Whether an uploaded file is a PDF that can be signed here, and the pages it has.
 *
 * Refused, each in its own words on the screen:
 *   NOT_PDF      — a Word file, a picture: saved as PDF it looks as its author meant it, and
 *                  converted by us it would not;
 *   PASSWORD     — a protected file: nothing can be put on it;
 *   SIGNED       — it already carries a qualified signature (SİMA, ASAN İmza…). Writing anything
 *                  into such a file breaks that signature, so it is not touched;
 *   BROKEN, TOO_MANY_PAGES, TOO_LARGE.
 */
import { PDFDocument, PDFDict, PDFName, PDFArray, PDFRef } from "pdf-lib"
import type { PageSize } from "@/lib/sign-docs/places"

export const SIGN_FILE_MAX_BYTES = 10 * 1024 * 1024
export const SIGN_FILE_MAX_PAGES = 100
export const SIGN_FILES_MAX = 10

export type PdfProblem = "NOT_PDF" | "PASSWORD" | "SIGNED" | "BROKEN" | "TOO_MANY_PAGES" | "TOO_LARGE"

/** The page as a reader shows it: its crop, turned. */
export function shownPageSize(page: { getCropBox(): { width: number; height: number }; getRotation(): { angle: number } }): PageSize {
  const box = page.getCropBox()
  const turned = (((page.getRotation().angle % 180) + 180) % 180) === 90
  return turned ? { width: box.height, height: box.width } : { width: box.width, height: box.height }
}

/** A signature field with a value: somebody's certificate already holds this file. */
function carriesSignature(pdf: PDFDocument): boolean {
  const form = pdf.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict)
  const seen = new Set<unknown>()
  const walk = (fields: PDFArray | undefined, inherited: boolean): boolean => {
    if (!fields) return false
    for (let i = 0; i < fields.size(); i++) {
      const raw = fields.get(i)
      if (raw instanceof PDFRef) {
        if (seen.has(raw)) continue
        seen.add(raw)
      }
      const field = pdf.context.lookup(raw)
      if (!(field instanceof PDFDict)) continue
      const type = field.lookup(PDFName.of("FT"))
      const signature = type ? type === PDFName.of("Sig") : inherited
      if (signature && field.has(PDFName.of("V"))) return true
      if (walk(field.lookupMaybe(PDFName.of("Kids"), PDFArray), signature)) return true
    }
    return false
  }
  return walk(form?.lookupMaybe(PDFName.of("Fields"), PDFArray), false)
}

export async function inspectPdf(bytes: Buffer): Promise<{ ok: true; pages: PageSize[] } | { ok: false; problem: PdfProblem }> {
  if (bytes.length > SIGN_FILE_MAX_BYTES) return { ok: false, problem: "TOO_LARGE" }
  // Readers accept the header anywhere in the first kilobyte.
  if (!bytes.subarray(0, 1024).includes("%PDF-")) return { ok: false, problem: "NOT_PDF" }
  let pdf: PDFDocument
  try {
    pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })
  } catch {
    return { ok: false, problem: "BROKEN" }
  }
  if (pdf.isEncrypted) return { ok: false, problem: "PASSWORD" }
  try {
    if (carriesSignature(pdf)) return { ok: false, problem: "SIGNED" }
    const pages = pdf.getPages().map(shownPageSize)
    if (pages.length === 0 || pages.some((p) => !(p.width > 0 && p.height > 0))) return { ok: false, problem: "BROKEN" }
    if (pages.length > SIGN_FILE_MAX_PAGES) return { ok: false, problem: "TOO_MANY_PAGES" }
    return { ok: true, pages: pages.map((p) => ({ width: Math.round(p.width * 100) / 100, height: Math.round(p.height * 100) / 100 })) }
  } catch {
    return { ok: false, problem: "BROKEN" }
  }
}

/**
 * Several files signed as one: their pages one after another, in the order given. Each was read by `inspectPdf`
 * first, so none is protected or carries somebody's certificate. A form's values become part of its page.
 */
export async function mergePdfs(files: readonly Buffer[]): Promise<Buffer> {
  const whole = await PDFDocument.create()
  for (const bytes of files) {
    const one = await PDFDocument.load(bytes, { updateMetadata: false })
    try {
      if (one.getForm().getFields().length > 0) one.getForm().flatten()
    } catch {
      // a form pdf-lib cannot draw stays on its page as the file shows it
    }
    for (const page of await whole.copyPages(one, one.getPageIndices())) whole.addPage(page)
  }
  return Buffer.from(await whole.save())
}
