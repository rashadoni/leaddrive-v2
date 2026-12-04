/**
 * Reads a company's .docx into the paragraphs word-template-draft.ts builds a template from.
 *
 * mammoth reads the document the way Word shows it: tracked insertions are kept and deletions dropped (so the
 * text is the accepted one), list numbering is a property of the paragraph, highlighted runs carry their colour.
 * Its document tree is taken before it becomes HTML (`transformDocument`); the HTML itself is not used. Images are
 * never read out of the archive. Headers, footers and tracked changes are noticed from the archive's own parts —
 * mammoth does not read the first and hides the second — so the page can say what was not carried.
 *
 * A blank is not always «______» (owner 2026-12-03, «давай» on the gaps found after the first release):
 *   - spaces or a tab underlined, or shaded, are a blank the eye reads as a line — they become «______»;
 *   - a run shaded with a colour (`w:shd`) is marked like a highlighted one: mammoth reads only `w:highlight`, so
 *     the archive's text is given the highlight before mammoth reads it;
 *   - a Word content control still showing its prompt («Место для ввода текста», «Click or tap here…») is a blank
 *     named by its own title (`w:alias`): it becomes «[title]», which the builder turns into a question so named.
 */
import JSZip from "jszip"
import mammoth from "mammoth"
import type { WordDocument, WordParagraph, WordPiece } from "./word-template-draft"

/** Images are counted, never decoded. */
const NO_IMAGES = mammoth.images.imgElement(async () => ({ src: "" }))

const HEADING_STYLE = /^(?:heading|заголовок|başlıq|title|название|subtitle)/iu
const HEADING_ID = /^(?:Heading\d|Title|Subtitle)$/u

/* mammoth's document tree (lib/documents.js); its typings call it `any`. */
interface Node {
  type: string
  children?: Node[]
  value?: string
  breakType?: string
  checked?: boolean
  isBold?: boolean
  isUnderline?: boolean
  highlight?: string | null
  styleId?: string | null
  styleName?: string | null
  alignment?: string | null
  numbering?: { level?: string | number; isOrdered?: boolean } | null
  comments?: unknown[]
}

interface Counts {
  images: number
  notes: number
  tables: number
}

/** The paragraph's own text, run by run. */
function piecesOf(node: Node, counts: Counts, bold: { runs: number; boldRuns: number }, out: WordPiece[], marked = false): void {
  for (const child of node.children ?? []) {
    switch (child.type) {
      case "run": {
        const text: WordPiece[] = []
        piecesOf(child, counts, bold, text, Boolean(child.highlight))
        const value = text.map((t) => t.text).join("")
        // Underlined or shaded spaces are a line to write on.
        if ((child.isUnderline || child.highlight) && value.trim() === "" && (value.length >= 2 || value.includes("\t"))) {
          out.push({ text: "_".repeat(Math.min(20, Math.max(6, value.length))), marked: false })
          break
        }
        if (value.trim()) {
          bold.runs += 1
          if (child.isBold) bold.boldRuns += 1
        }
        out.push(...text)
        break
      }
      case "text":
        out.push({ text: child.value ?? "", marked })
        break
      case "tab":
        out.push({ text: "\t", marked })
        break
      case "break":
        // a page or column break is a paragraph's end in all but name
        out.push({ text: "\n", marked: false })
        break
      case "checkbox":
        out.push({ text: child.checked ? "☑" : "☐", marked })
        break
      case "image":
        counts.images += 1
        break
      case "noteReference":
        counts.notes += 1
        break
      case "hyperlink":
      default:
        if (child.children) piecesOf(child, counts, bold, out, marked)
    }
  }
}

function paragraphOf(node: Node, counts: Counts, table: number | null): WordParagraph {
  const pieces: WordPiece[] = []
  const bold = { runs: 0, boldRuns: 0 }
  piecesOf(node, counts, bold, pieces)
  const numbering = node.numbering
  return {
    pieces,
    align: node.alignment ?? null,
    bold: bold.runs > 0 && bold.boldRuns === bold.runs,
    heading: HEADING_STYLE.test(node.styleName ?? "") || HEADING_ID.test(node.styleId ?? ""),
    list: numbering ? { level: Number(numbering.level ?? 0) || 0, ordered: numbering.isOrdered !== false } : null,
    table,
  }
}

/** A table's rows become one paragraph each, the cells' text joined « — ». */
function rowsOf(node: Node, counts: Counts, table: number, out: WordParagraph[]): void {
  for (const row of node.children ?? []) {
    if (row.type !== "tableRow") continue
    const cells: WordPiece[][] = []
    for (const cell of row.children ?? []) {
      if (cell.type !== "tableCell") continue
      const parts: WordPiece[] = []
      for (const inner of cell.children ?? []) {
        if (inner.type === "paragraph") {
          const p = paragraphOf(inner, counts, table)
          if (parts.length > 0 && p.pieces.some((x) => x.text.trim())) parts.push({ text: " ", marked: false })
          parts.push(...p.pieces)
        } else if (inner.type === "table") {
          counts.tables += 1
          const nested: WordParagraph[] = []
          rowsOf(inner, counts, table, nested)
          for (const p of nested) parts.push({ text: " ", marked: false }, ...p.pieces)
        }
      }
      if (parts.some((x) => x.text.trim())) cells.push(parts)
    }
    if (cells.length === 0) continue
    const pieces: WordPiece[] = []
    cells.forEach((cell, i) => {
      if (i > 0) pieces.push({ text: " — ", marked: false })
      pieces.push(...cell.map((x) => ({ ...x, text: x.text.replace(/\n/g, " ") })))
    })
    out.push({ pieces, align: null, bold: false, heading: false, list: null, table })
  }
}

function walk(nodes: Node[], counts: Counts, out: WordParagraph[]): void {
  for (const node of nodes) {
    if (node.type === "paragraph") {
      const p = paragraphOf(node, counts, null)
      // a line break inside a paragraph splits it, as the eye reads it
      const text = p.pieces.map((x) => x.text).join("")
      if (!text.includes("\n")) {
        out.push(p)
        continue
      }
      let current: WordPiece[] = []
      const flush = (first: boolean) => {
        out.push({ ...p, pieces: current, list: first ? p.list : null })
        current = []
      }
      let first = true
      for (const piece of p.pieces) {
        const parts = piece.text.split("\n")
        parts.forEach((part, i) => {
          if (i > 0) {
            flush(first)
            first = false
          }
          if (part) current.push({ text: part, marked: piece.marked })
        })
      }
      flush(first)
    } else if (node.type === "table") {
      counts.tables += 1
      rowsOf(node, counts, counts.tables, out)
    } else if (node.children) {
      walk(node.children, counts, out)
    }
  }
}

const SHADED = /<w:shd\b[^>]*\bw:fill="([0-9A-Fa-f]{6})"/u
const TEXT_RUN = /<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/gu

/**
 * The body as the builder should read it: shaded runs highlighted, prompts of content controls as blanks. Only
 * `word/document.xml` changes; anything that fails leaves the file as it was.
 */
export function markBlanksInXml(xml: string): string {
  // Shading of a run — not of a paragraph or a table cell, which are layout.
  let next = xml.replace(/<w:rPr>([\s\S]*?)<\/w:rPr>/gu, (whole, inner: string) => {
    if (/<w:highlight\b/u.test(inner)) return whole
    const fill = SHADED.exec(inner)?.[1]
    if (!fill || /^f{6}$/iu.test(fill)) return whole
    return `<w:rPr>${inner}<w:highlight w:val="yellow"/></w:rPr>`
  })
  next = next.replace(/<w:sdt>([\s\S]*?)<\/w:sdt>/gu, (whole, inner: string) => {
    const props = /<w:sdtPr>([\s\S]*?)<\/w:sdtPr>/u.exec(inner)?.[1] ?? ""
    if (!/<w:showingPlcHdr\b/u.test(props)) return whole
    const title = (/<w:alias\s+w:val="([^"]*)"/u.exec(props)?.[1] ?? "").trim()
    const label = title && !/[[\]<>]/u.test(title) ? `[${title}]` : "______"
    let first = true
    return whole.replace(/<w:sdtContent>([\s\S]*?)<\/w:sdtContent>/u, (content) =>
      content.replace(TEXT_RUN, () => {
        if (!first) return "<w:t></w:t>"
        first = false
        return `<w:t xml:space="preserve">${label}</w:t>`
      }),
    )
  })
  return next
}

/** The archive read once: the body prepared for mammoth, and what the page says was not carried. */
async function prepare(buffer: Buffer): Promise<{ buffer: Buffer; headersFooters: boolean; trackedChanges: boolean }> {
  try {
    const zip = await JSZip.loadAsync(buffer)
    let headersFooters = false
    for (const name of Object.keys(zip.files)) {
      if (!/^word\/(?:header|footer)\d*\.xml$/u.test(name)) continue
      const xml = await zip.file(name)?.async("string")
      if (xml && /<w:t[ >][^<]*\S/u.test(xml)) {
        headersFooters = true
        break
      }
    }
    const body = (await zip.file("word/document.xml")?.async("string")) ?? ""
    const trackedChanges = /<w:(?:ins|del|moveFrom|moveTo)\s/u.test(body)
    const marked = body ? markBlanksInXml(body) : body
    if (marked === body) return { buffer, headersFooters, trackedChanges }
    zip.file("word/document.xml", marked)
    return { buffer: await zip.generateAsync({ type: "nodebuffer" }), headersFooters, trackedChanges }
  } catch {
    return { buffer, headersFooters: false, trackedChanges: false }
  }
}

/** Reads the document. Throws what mammoth throws on a file that is not a readable .docx. */
export async function readWordDocument(original: Buffer): Promise<WordDocument> {
  const { buffer, ...noticed } = await prepare(original)
  let tree: Node | null = null
  await mammoth.convertToHtml(
    { buffer },
    {
      convertImage: NO_IMAGES,
      transformDocument: (document: Node) => {
        tree = document
        return document
      },
    },
  )
  const root = tree as Node | null
  if (!root) throw new Error("document not read")
  const counts: Counts = { images: 0, notes: 0, tables: 0 }
  const paragraphs: WordParagraph[] = []
  walk(root.children ?? [], counts, paragraphs)
  return {
    paragraphs,
    images: counts.images,
    comments: Array.isArray(root.comments) ? root.comments.length : 0,
    notes: counts.notes,
    tables: counts.tables,
    ...noticed,
  }
}
