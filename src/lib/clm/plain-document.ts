/**
 * A contract that is only text — a PDF or an old .doc — as the paragraphs the template builder reads
 * (src/lib/clm/word-template-draft.ts). Owner 2026-12-20, «сделай» on «.doc и PDF при загрузке из Word».
 *
 * Shared by the browser and the server: the page reads a PDF with pdf.js where it already draws PDFs
 * (src/lib/client/pdf-text.ts), turns its lines into paragraphs here and sends only the paragraphs; the route checks
 * them (`plainParagraphsOf`) and builds the template as from a .docx. A .doc is read on the server
 * (src/lib/clm/word97-read.ts) and ends here too.
 *
 * What a plain text does not carry, the page says (`plain`): no highlights or underlines marking the places to fill,
 * no Word list numbers — a number typed in the text («3.», «3.1.») still starts a clause. «______» still is a blank.
 *
 * A PDF has lines, not paragraphs. A line goes on the paragraph above it unless something says a new one starts:
 * a bigger gap than between the lines of a paragraph, a clause number or a bullet at its start, a short line above
 * that ended a sentence, a line of capitals above (a heading), or a first-line indent. A word broken with a hyphen
 * at the line's end is joined back. Page numbers and the lines every page repeats (a running header) are dropped.
 */
import type { WordDocument, WordParagraph } from "./word-template-draft"

export type PlainSource = "doc" | "pdf"

/** What the route takes from the page — far beyond a contract, short of what would choke the builder. */
export const PLAIN_LIMITS = { paragraphs: 4000, chars: 20_000, total: 1_500_000 } as const
export const PDF_MAX_PAGES = 80

/** A text item of pdf.js `getTextContent()`: its string and where it stands (transform[4], transform[5]). */
export interface PdfTextItem {
  str: string
  transform: number[]
  width?: number
  height?: number
  hasEOL?: boolean
}

export interface PlainLine {
  text: string
  /** Left edge, bottom of the baseline (PDF space: y grows upwards), font size, right edge. */
  x: number
  y: number
  size: number
  right: number
}

/** A page's text items as its lines, top to bottom, each left to right. */
export function pdfPageLines(items: readonly PdfTextItem[]): PlainLine[] {
  const pieces = items
    .filter((item) => typeof item.str === "string" && item.str !== "" && Array.isArray(item.transform) && item.transform.length >= 6)
    .map((item) => {
      const size = Math.abs(item.height || item.transform[3] || item.transform[0] || 10) || 10
      const x = item.transform[4]
      return { str: item.str, x, y: item.transform[5], size, right: x + (item.width ?? item.str.length * size * 0.5) }
    })
    .sort((a, b) => b.y - a.y || a.x - b.x)
  const lines: Array<{ items: typeof pieces; y: number; size: number }> = []
  for (const piece of pieces) {
    const line = lines.find((l) => Math.abs(l.y - piece.y) <= Math.max(l.size, piece.size) * 0.45)
    if (line) {
      line.items.push(piece)
      line.size = Math.max(line.size, piece.size)
    } else lines.push({ items: [piece], y: piece.y, size: piece.size })
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map((line) => {
      const sorted = line.items.sort((a, b) => a.x - b.x)
      let text = ""
      let end = -Infinity
      for (const item of sorted) {
        // pdf.js gives words one by one or with their spaces: a gap wider than a third of the size is a space
        if (text && !/\s$/u.test(text) && !/^\s/u.test(item.str) && item.x - end > line.size * 0.2) text += " "
        text += item.str
        end = Math.max(end, item.right)
      }
      return { text: text.replace(/\s+/gu, " ").trim(), x: sorted[0].x, y: line.y, size: line.size, right: end }
    })
    .filter((line) => line.text !== "")
}

/** A page number or «Səhifə 2 / 5» alone on its line. */
const PAGE_NUMBER = /^(?:[-–—]?\s*\d{1,3}\s*[-–—]?|(?:səhifə|страница|стр\.?|page)\s*\d{1,3}(?:\s*(?:\/|из|of|-dən|dən)\s*\d{1,3})?|\d{1,3}\s*(?:\/|из|of)\s*\d{1,3})$/iu
/** A clause number, a sub-clause, a bullet or a lettered item at the line's start. */
const STARTS_ITEM = /^(?:\d{1,3}(?:\.\d{1,3})*[.)](?:\s|$)|\d{1,3}\.\d{1,3}(?:\.\d{1,3})*\s|[-–—•●▪◦*]\s|\(?[a-zа-яə]\)\s|(?:maddə|статья|article|раздел|bölmə|section)\s+\d)/iu
const ENDS_SENTENCE = /[.:;!?»"”)]$/u
const isCapitals = (text: string) => /\p{L}/u.test(text) && text === text.toLocaleUpperCase() && text.replace(/[^\p{L}]/gu, "").length >= 3

/** The lines of all pages as paragraphs. */
export function paragraphsOfLines(pages: readonly (readonly PlainLine[])[]): string[] {
  // A line most pages carry as their top or bottom line at the same height — a running header or footer — is not the
  // contract's text. Numbers in it (the page's own) do not make it another line.
  const keyOf = (line: PlainLine) => `${Math.round(line.y / 3)}|${line.text.replace(/\d+/gu, "#")}`
  const repeated = new Set<string>()
  if (pages.length >= 3) {
    const seen = new Map<string, number>()
    for (const page of pages) {
      const body = page.filter((l) => !PAGE_NUMBER.test(l.text))
      const edges = new Set([body[0], body[body.length - 1]].filter((l): l is PlainLine => Boolean(l)).map(keyOf))
      for (const key of edges) seen.set(key, (seen.get(key) ?? 0) + 1)
    }
    for (const [key, count] of seen) if (count >= Math.ceil(pages.length * 0.6)) repeated.add(key)
  }

  const out: string[] = []
  let open = false
  for (const page of pages) {
    const lines = page.filter((l) => !PAGE_NUMBER.test(l.text) && !repeated.has(keyOf(l)))
    if (lines.length === 0) continue
    const left = Math.min(...lines.map((l) => l.x))
    const right = Math.max(...lines.map((l) => l.right))
    const gaps = lines.slice(1).map((l, i) => lines[i].y - l.y).filter((g) => g > 0).sort((a, b) => a - b)
    // the space between a paragraph's own lines: the lower quarter of the gaps, since every paragraph break widens one
    const gap = gaps.length ? gaps[Math.floor(gaps.length / 4)] : lines[0].size * 1.2
    lines.forEach((line, i) => {
      const prev = i > 0 ? lines[i - 1] : null
      const last = out.length ? out[out.length - 1] : ""
      const shortAbove = prev ? prev.right < right - (right - left) * 0.2 : false
      const newParagraph =
        !open ||
        STARTS_ITEM.test(line.text) ||
        (prev !== null && prev.y - line.y > gap * 1.45) ||
        (prev !== null && isCapitals(prev.text) && !isCapitals(line.text)) ||
        (prev !== null && shortAbove && ENDS_SENTENCE.test(prev.text)) ||
        (prev !== null && line.x > left + line.size * 1.5 && ENDS_SENTENCE.test(prev.text)) ||
        (prev === null && ENDS_SENTENCE.test(last) && !/^\p{Ll}/u.test(line.text))
      if (newParagraph) {
        out.push(line.text)
        open = true
        return
      }
      // a word broken at the line's end: «müqavi-» + «lə» is «müqavilə»
      out[out.length - 1] = /\p{L}-$/u.test(last) && /^\p{Ll}/u.test(line.text) ? last.slice(0, -1) + line.text : `${last} ${line.text}`
    })
  }
  return out.map((p) => p.replace(/\s+/gu, " ").trim()).filter((p) => p !== "")
}

/**
 * The paragraphs the page sent, checked: an array of strings within PLAIN_LIMITS, or null. Control characters are
 * dropped; nothing in them is HTML — the builder escapes what it writes.
 */
export function plainParagraphsOf(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > PLAIN_LIMITS.paragraphs) return null
  let total = 0
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== "string" || item.length > PLAIN_LIMITS.chars) return null
    total += item.length
    if (total > PLAIN_LIMITS.total) return null
    const clean = item.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/gu, " ").replace(/\s+/gu, " ").trim()
    if (clean) out.push(clean)
  }
  return out.length ? out : null
}

/** Paragraphs of text as the document the template builder reads. */
export function plainWordDocument(paragraphs: ReadonlyArray<string | { text: string; table: number | null }>): WordDocument {
  const tables = new Set<number>()
  const list: WordParagraph[] = paragraphs.map((p) => {
    const { text, table } = typeof p === "string" ? { text: p, table: null } : p
    if (table !== null) tables.add(table)
    return { pieces: [{ text, marked: false }], align: null, bold: false, heading: false, list: null, table }
  })
  return { paragraphs: list, images: 0, comments: 0, notes: 0, tables: tables.size, headersFooters: false, trackedChanges: false, columns: null }
}
