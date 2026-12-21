/**
 * Draws a PDF in the browser with pdf.js, served as files from /vendor/pdfjs
 * (see its README for why it is not a bundled dependency).
 *
 * The bytes are fetched here, with the page's own session or signing link, and
 * handed to pdf.js — it never goes to the network itself except for the fonts
 * beside it. Scripts inside a PDF are not run (`isEvalSupported: false`, and
 * this build has no scripting module).
 */
const BASE = "/vendor/pdfjs"

export interface PdfViewport { width: number; height: number }
export interface PdfPageProxy {
  getViewport(input: { scale: number }): PdfViewport
  render(input: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport }): { promise: Promise<void>; cancel(): void }
}
export interface PdfDocument {
  numPages: number
  getPage(number: number): Promise<PdfPageProxy>
  destroy(): Promise<void>
}
export interface PdfJs {
  GlobalWorkerOptions: { workerSrc: string }
  getDocument(input: Record<string, unknown>): { promise: Promise<PdfDocument> }
}

let library: Promise<PdfJs> | null = null

export function pdfJs(): Promise<PdfJs> {
  if (!library) {
    const address = `${BASE}/pdf.min.mjs`
    library = (import(/* webpackIgnore: true */ /* turbopackIgnore: true */ address) as Promise<PdfJs>).then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = `${BASE}/pdf.worker.min.mjs`
      return lib
    })
    // a lost connection must not leave every later attempt with the same failure
    library.catch(() => { library = null })
  }
  return library
}

/** Opens the PDF at an address of this site. Throws when it cannot be read — the caller offers the file itself. */
export async function openPdf(url: string): Promise<PdfDocument> {
  // ten megabytes over a slow phone fit in two minutes; silence after that is an error the page can say
  const [lib, res] = await Promise.all([pdfJs(), fetch(url, { signal: AbortSignal.timeout(120_000) })])
  if (!res.ok) throw new Error(`pdf ${res.status}`)
  const data = new Uint8Array(await res.arrayBuffer())
  return lib.getDocument({ data, isEvalSupported: false, standardFontDataUrl: `${BASE}/standard_fonts/` }).promise
}

/** Opens a PDF the person has just chosen — its bytes, before anything is uploaded. */
export async function openPdfBytes(data: Uint8Array): Promise<PdfDocument> {
  const lib = await pdfJs()
  return lib.getDocument({ data, isEvalSupported: false, standardFontDataUrl: `${BASE}/standard_fonts/` }).promise
}

/** The drawing is never larger than this: phones refuse a bigger canvas and show a blank page. */
const MAX_CANVAS_PIXELS = 12_000_000

/** How many canvas pixels a page gets per CSS pixel: the screen's own density, within what a phone can hold. */
export function canvasDensity(width: number, height: number, devicePixelRatio: number): number {
  const wanted = Math.min(3, Math.max(1, devicePixelRatio || 1))
  const area = width * height * wanted * wanted
  return area > MAX_CANVAS_PIXELS ? Math.sqrt(MAX_CANVAS_PIXELS / (width * height)) : wanted
}
